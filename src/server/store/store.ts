import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { MAX_ATTACHMENT_BYTES, attachmentTypes, sniffAttachmentType, type AttachmentType } from '../../contracts/attachments';
import { ledgerSchema, personName, requestSchema, type Command, type ExpenseAttachment, type Ledger } from '../../contracts/ledger';
import { LedgerError, type Account, type InviteTarget, type SharedStore } from '../../contracts/shared';
import { apply } from '../../domain/apply';
import { canEditExpense } from '../../domain/expense';
import { canSetExpenseSharePaid, expenseRepayments, repaymentToUndo } from '../../domain/money/expense-payments';
import { checkCapacity, insertMembers, invitePeople, resolvePeople, respondToInvitation, revokeDelegated } from './people';
import { rateLimit } from './ratelimit';

type Params = (string | number | boolean | null | Uint8Array | string[])[];
export interface Connection {
  query<Row extends object>(text: string, params?: Params): Promise<Row[]>;
}
export interface Database extends Connection {
  transaction<T>(fn: (tx: Connection) => Promise<T>): Promise<T>;
}

// PostgreSQL text/JSONB cannot preserve NULs or unpaired UTF-16 surrogates.
function isDatabaseText(value: string) {
  return !value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value);
}

function scope(account: Account) {
  const { id: actorId } = account;
  const profile = personName.safeParse(account.displayName);
  if (!profile.success || !isDatabaseText(profile.data) || typeof actorId !== 'string' || !actorId ||
      actorId.length > 255 || !isDatabaseText(actorId)) throw new LedgerError('invalid');
  return { actorId, profile: profile.data };
}

function checkTarget(target: InviteTarget) {
  const id = /^[a-zA-Z0-9-]{1,64}$/;
  const { groupId, memberId } = target ?? {};
  if (typeof groupId !== 'string' || typeof memberId !== 'string' ||
      !id.test(groupId) || !id.test(memberId)) throw new LedgerError('invalid');
  return { groupId, memberId };
}

async function safe<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    // Log only a bounded classification for alerting; never request data or driver messages.
    console.error('[store] operation failed', error instanceof Error ? error.name : 'unknown');
    // Do not surface driver diagnostics, connection details, or ledger data.
    throw new LedgerError('unavailable');
  }
}

// A single statement gives the caller a consistent, membership-scoped snapshot.
async function queryLedger(db: Connection, personal: boolean, attachments: boolean, actorId: string, profile: string, groupId: string | null) {
  const [ledger] = await db.query<Ledger>(`
    SELECT COALESCE((SELECT profile FROM splitdvide_private.accounts WHERE id = $1), $2) AS profile,
           (SELECT jsonb_agg(jsonb_build_object('id', i.id, 'groupName', g.name, 'inviter', m.name,
              'expiresAt', to_char(i.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY i.expires_at)
            FROM splitdvide_private.group_invitations i JOIN splitdvide_private.groups g ON g.id = i.group_id
            JOIN splitdvide_private.members m ON m.group_id = g.id AND m.id = i.inviter
            WHERE i.recipient = $1 AND i.expires_at > clock_timestamp()) AS "groupInvites",
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'id', g.id, 'name', g.name, 'theme', g.theme, 'currency', g.currency,
               'revision', g.revision, 'sample', false, 'viewerId', viewer.id,
               'ownerId', (SELECT m.id FROM splitdvide_private.members m
                           WHERE m.group_id = g.id AND m.role = 'owner'),
               'settlement', (SELECT e.entry FROM splitdvide_private.entries e
                              WHERE e.group_id = g.id AND e.entry ->> 'kind' = 'settlementRoute'
                              ORDER BY e.revision DESC LIMIT 1),
               'description', g.description, 'photo', g.photo,
               'membersCanAdd', g.members_can_add, 'membersCanEdit', g.members_can_edit,
               'adminIds', ARRAY(SELECT m.id FROM splitdvide_private.members m
                 WHERE m.group_id = g.id AND m.is_admin ORDER BY m.position),
               'adminCandidates', CASE WHEN viewer.role = 'owner' THEN ARRAY(
                 SELECT m.id FROM splitdvide_private.members m WHERE m.group_id = g.id
                   AND m.role = 'member' AND m.account_id IS NOT NULL AND m.removed_at IS NULL ORDER BY m.position
               ) END,
               'pendingCount', (SELECT count(*) FROM splitdvide_private.group_invitations i
                 WHERE i.group_id = g.id AND i.expires_at > statement_timestamp()),
               'pendingInvites', COALESCE((
                 -- Owners can cancel delegated invitations, but do not see another
                 -- member's contacts until those people actually join.
                 SELECT jsonb_agg(jsonb_build_object('id', i.id, 'inviter', i.inviter) ||
                   CASE WHEN i.inviter = viewer.id THEN jsonb_build_object('name', i.label, 'peerId', p.id)
                        ELSE '{}'::jsonb END ORDER BY i.expires_at)
                 FROM splitdvide_private.group_invitations i
                 JOIN splitdvide_private.social_profiles p ON p.account_id = i.recipient
                 WHERE i.group_id = g.id AND i.expires_at > statement_timestamp()
                   AND (viewer.role = 'owner' OR i.inviter = viewer.id)
               ), '[]'::jsonb),
               'expenseRounding', (SELECT e.entry FROM splitdvide_private.entries e
                                   WHERE e.group_id = g.id AND e.entry ->> 'kind' = 'expenseRounding'
                                   ORDER BY e.revision DESC LIMIT 1),
               'inviteSlots', CASE WHEN viewer.role = 'owner' OR viewer.is_admin OR g.members_can_add THEN COALESCE((
                 SELECT jsonb_agg(m.id ORDER BY m.position) FROM splitdvide_private.members m
                 WHERE m.group_id = g.id AND m.account_id IS NULL AND m.removed_at IS NULL
                   AND (viewer.role = 'owner' OR m.added_by = viewer.id)
               ), '[]'::jsonb) END,
               'issuedInvites', CASE WHEN viewer.role = 'owner' OR viewer.is_admin OR g.members_can_add THEN COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('memberId', i.member_id, 'expiresAt',
                   to_char(i.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY i.member_id)
                 FROM splitdvide_private.invites i JOIN splitdvide_private.members m
                   ON m.group_id = i.group_id AND m.id = i.member_id
                 WHERE i.group_id = g.id AND (viewer.role = 'owner' OR m.added_by = viewer.id)
               ), '[]'::jsonb) END,
               'members', (
                 SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', m.id, 'name', m.name,
                   'removedAt', CASE WHEN m.removed_at IS NULL THEN NULL ELSE
                     to_char(m.removed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END)) ORDER BY m.position)
                 FROM splitdvide_private.members m WHERE m.group_id = g.id
               ),
               'entries', COALESCE((
                 SELECT jsonb_agg(e.entry ORDER BY e.revision DESC)
                 FROM splitdvide_private.entries e
                 WHERE e.group_id = g.id AND e.entry ->> 'kind' NOT IN ('settlementRoute', 'expenseRounding')
               ), '[]'::jsonb)
             ) ORDER BY g.created_at DESC, g.id)
             FROM splitdvide_private.members viewer
             JOIN splitdvide_private.groups g ON g.id = viewer.group_id
             WHERE viewer.account_id = $1 AND viewer.removed_at IS NULL AND ($3::text IS NULL OR g.id = $3)
           ), '[]'::jsonb) AS groups,
           ${personal ? `COALESCE((
             SELECT jsonb_agg(p.entry ORDER BY p.entry ->> 'date' DESC, p.entry ->> 'createdAt' DESC, p.id)
             FROM splitdvide_private.personal_entries p WHERE p.account_id = $1
           ), '[]'::jsonb)` : `'[]'::jsonb`} AS personal
  `, [actorId, profile, groupId]);
  return ledgerSchema.parse({ ...ledger, groupInvites: ledger.groupInvites ?? undefined, personalEnabled: personal, attachmentsEnabled: attachments });
}

async function lockAccount(tx: Connection, id: string, profile: string) {
  await tx.query(`
    INSERT INTO splitdvide_private.accounts (id, profile) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING
  `, [id, profile]);
  // Serializes idempotency and profile/slot changes for this account across transactions.
  const [account] = await tx.query<{ profile: string }>(
    'SELECT profile FROM splitdvide_private.accounts WHERE id = $1 FOR NO KEY UPDATE', [id]);
  return account.profile;
}

function groupPermission(command: Extract<Command, { groupId: string }>) {
  switch (command.type) {
    case 'removeMember':
    case 'setExpenseRounding':
    case 'setSettlementRoute': return 'owner';
    case 'setMemberAccess': return command.adminIds ? 'owner' : 'admin';
    case 'deleteGroup': return 'admin';
    case 'updateGroup': return command.rounding === undefined ? 'edit' : 'owner';
    case 'addPeople':
    case 'addMember': return 'add';
    default: return 'member';
  }
}

async function lockGroup(tx: Connection, actorId: string, groupId: string, permission: ReturnType<typeof groupPermission>) {
  const [group] = await tx.query<{ revision: number; delegate: string | null }>(`
    SELECT g.revision, CASE WHEN viewer.role <> 'owner' THEN viewer.id END AS delegate
    FROM splitdvide_private.groups g
    JOIN splitdvide_private.members viewer ON viewer.group_id = g.id AND viewer.account_id = $1 AND viewer.removed_at IS NULL
    WHERE g.id = $2 AND ($3 = 'member' OR viewer.role = 'owner' OR ($3 <> 'owner' AND viewer.is_admin)
      OR ($3 = 'add' AND g.members_can_add) OR ($3 = 'edit' AND g.members_can_edit))
    FOR UPDATE OF g, viewer
  `, [actorId, groupId, permission]);
  if (!group) throw new LedgerError('forbidden');
  return group;
}

async function lockInviteSlot(tx: Connection, actorId: string, groupId: string, memberId: string) {
  const group = await lockGroup(tx, actorId, groupId, 'add');
  if (group.delegate) {
    const [slot] = await tx.query(`
      SELECT 1 FROM splitdvide_private.members WHERE group_id = $1 AND id = $2 AND added_by = $3
        AND account_id IS NULL AND removed_at IS NULL
    `, [groupId, memberId, group.delegate]);
    if (!slot) throw new LedgerError('forbidden');
  }
  return group;
}

async function advanceRevision(tx: Connection, actorId: string, groupId: string, expected: number) {
  const [updated] = await tx.query<{ id: string }>(`
    UPDATE splitdvide_private.groups g SET revision = revision + 1
    WHERE g.id = $2 AND g.revision = $3 AND EXISTS (
      SELECT 1 FROM splitdvide_private.members viewer
      WHERE viewer.group_id = g.id AND viewer.account_id = $1 AND viewer.removed_at IS NULL
    )
    RETURNING g.id
  `, [actorId, groupId, expected]);
  if (!updated) throw new LedgerError('conflict');
}

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function createSharedStore(db: Database): SharedStore {
  // Cache a positive result only for this store. Recheck a missing table so a
  // freshly applied migration is picked up without restarting the server.
  let personalReady = false;
  let attachmentsReady = false;
  async function personalAvailable(connection: Connection) {
    if (personalReady) return true;
    const [row] = await connection.query<{ present: boolean }>(
      `SELECT to_regclass('splitdvide_private.personal_entries') IS NOT NULL AS present`);
    personalReady = row?.present === true;
    return personalReady;
  }
  async function attachmentsAvailable(connection: Connection) {
    if (attachmentsReady) return true;
    const [row] = await connection.query<{ present: boolean }>(
      `SELECT to_regclass('splitdvide_private.attachments') IS NOT NULL AS present`);
    attachmentsReady = row?.present === true;
    return attachmentsReady;
  }
  async function readLedger(connection: Connection, actorId: string, profile: string, groupId: string | null = null) {
    return queryLedger(connection, await personalAvailable(connection), await attachmentsAvailable(connection),
      actorId, profile, groupId);
  }

  async function deleteGroups(tx: Connection, ids: string[]) {
    await tx.query(`
      DELETE FROM splitdvide_private.reminder_queue q USING splitdvide_private.recurring_rules r
      WHERE q.kind = 'recurring' AND q.ref = r.id::text AND r.group_id = ANY($1::text[])
    `, [ids]);
    await tx.query('DELETE FROM splitdvide_private.recurring_rules WHERE group_id = ANY($1::text[])', [ids]);
    if (await attachmentsAvailable(tx)) {
      await tx.query('DELETE FROM splitdvide_private.attachments WHERE group_id = ANY($1::text[])', [ids]);
    }
    await tx.query('DELETE FROM splitdvide_private.entries WHERE group_id = ANY($1::text[])', [ids]);
    await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = ANY($1::text[])', [ids]);
    // Pending account invitations cascade from the inviter's membership.
    await tx.query('DELETE FROM splitdvide_private.members WHERE group_id = ANY($1::text[])', [ids]);
    await tx.query('DELETE FROM splitdvide_private.groups WHERE id = ANY($1::text[])', [ids]);
  }

  return {
    read: account => safe(() => {
      const { actorId, profile } = scope(account);
      return readLedger(db, actorId, profile);
    }),

    write: (account, request) => safe(async () => {
      const { actorId, profile } = scope(account);
      const parsed = requestSchema.safeParse(request);
      if (!parsed.success) throw new LedgerError('invalid');
      const { operationId, command } = parsed.data;
      if (('name' in command && !isDatabaseText(command.name)) ||
          (command.type === 'createGroup' && !command.names.every(isDatabaseText)) ||
          (command.type === 'updateGroup' && !isDatabaseText(command.description)) ||
          ((command.type === 'addExpense' || command.type === 'reviseExpense') &&
            (!isDatabaseText(command.description) ||
              !(command.guests ?? []).every(person => isDatabaseText(person.name)) ||
              !(command.items ?? []).every(item => isDatabaseText(item.name)) ||
              !(command.attachments ?? []).every(item => isDatabaseText(item.name)))) ||
          ((command.type === 'voidExpense' || command.type === 'voidPayment') && !isDatabaseText(command.reason)) ||
          ((command.type === 'addPersonal' || command.type === 'revisePersonal') &&
            ((command.person != null && !isDatabaseText(command.person)) || !isDatabaseText(command.reason) ||
              (command.tag != null && !isDatabaseText(command.tag))))) throw new LedgerError('invalid');
      // Bind serialized JSON as text before casting to jsonb. Otherwise Postgres.js
      // serializes the string again, turning objects and arrays into JSON strings.
      const payload = JSON.stringify(command);

      return db.transaction(async tx => {
        // Personal writes are rejected until the deployment has the personal table.
        if ((command.type === 'addPersonal' || command.type === 'revisePersonal' ||
             command.type === 'settlePersonal' || command.type === 'deletePersonal') && !await personalAvailable(tx)) {
          throw new LedgerError('disabled');
        }
        const savedProfile = await lockAccount(tx, actorId, profile);
        await rateLimit(tx, 'ledger-write:' + actorId, 180, 60);
        const [replay] = await tx.query<{ matches: boolean; response: Ledger | null }>(`
          SELECT payload = $3::text::jsonb AS matches, CASE WHEN NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(response -> 'groups') AS saved(group_data)
            WHERE NOT EXISTS (
              SELECT 1 FROM splitdvide_private.members m
              JOIN splitdvide_private.groups g ON g.id = m.group_id
              -- Never replay a deleted group's data if its client-supplied ID is reused.
              WHERE g.created_at <= operations.committed_at AND m.group_id = saved.group_data ->> 'id' AND m.account_id = $1 AND m.removed_at IS NULL
            )
          ) THEN response END AS response
          FROM splitdvide_private.operations WHERE actor_id = $1 AND operation_id = $2
        `, [actorId, operationId, payload]);
        if (replay) {
          if (!replay.matches) throw new LedgerError('invalid');
          if (!replay.response) throw new LedgerError('forbidden');
          return ledgerSchema.parse(replay.response);
        }

        let before: Ledger = { profile: savedProfile, groups: [], personal: [] };
        if ('groupId' in command) {
          const { revision } = await lockGroup(tx, actorId, command.groupId, groupPermission(command));
          if (revision !== command.revision) throw new LedgerError('conflict');
          before = await readLedger(tx, actorId, profile, command.groupId);
          if (!before.groups.length) throw new LedgerError('forbidden');
          if (command.type === 'addMember' || command.type === 'addPeople') {
            await checkCapacity(tx, before.groups[0], command.type === 'addMember' ? 1 : command.peerIds.length);
          }
          if (command.type === 'reviseExpense' || command.type === 'voidExpense' ||
              command.type === 'voidPayment' || command.type === 'setGuestPaid' || command.type === 'setExpenseSharePaid') {
            const current = before.groups[0];
            const entry = current?.entries.find(candidate => candidate.id === command.id);
            const expected = command.type === 'voidPayment' ? 'payment' : 'expense';
            if (!current || !entry || entry.kind !== expected) throw new LedgerError('invalid');
            if (command.type === 'setGuestPaid') {
              if (entry.kind !== 'expense') throw new LedgerError('invalid');
              if (entry.creatorId !== current.viewerId && entry.payerId !== current.viewerId) throw new LedgerError('forbidden');
              if (!(entry.guests ?? []).some(person => person.id === command.guestId)) throw new LedgerError('invalid');
            } else if (command.type === 'setExpenseSharePaid') {
              if (!canSetExpenseSharePaid(current.viewerId, command, command.paid)) throw new LedgerError('forbidden');
            } else if (command.type === 'reviseExpense') {
              if (entry.kind !== 'expense' || entry.voided) throw new LedgerError('invalid');
              if (!canEditExpense(entry, current.viewerId)) throw new LedgerError('forbidden');
            } else if (entry.creatorId !== current.viewerId) throw new LedgerError('forbidden');
            if (entry.voided) throw new LedgerError('invalid');
            if (entry.version !== command.version) throw new LedgerError('conflict');
          }
        } else if (command.type === 'revisePersonal' || command.type === 'settlePersonal' || command.type === 'deletePersonal') {
          // Personal records are private to the account, so the lock above already covers them.
          before = await readLedger(tx, actorId, profile);
          const entry = before.personal.find(item => item.id === command.id);
          if (!entry) throw new LedgerError('invalid');
          if (entry.version !== command.version) throw new LedgerError('conflict');
        }
        // Receipt bytes live in the attachments table. Replace client-supplied metadata
        // with the stored canonical row and require the actor's own unattached upload.
        let executable: Command = command;
        if ((command.type === 'addExpense' || command.type === 'reviseExpense') && command.attachments?.length) {
          if (!await attachmentsAvailable(tx)) throw new LedgerError('disabled');
          const ids = command.attachments.map(item => item.id);
          const entryId = command.type === 'reviseExpense' ? command.id : null;
          const rows = entryId === null
            ? await tx.query<{ id: string; name: string; mime: AttachmentType; size: number }>(`
                SELECT id, name, mime, size FROM splitdvide_private.attachments
                WHERE group_id = $1 AND uploaded_by = $2 AND id = ANY($3::text[]) AND entry_id IS NULL
              `, [command.groupId, actorId, ids])
            : await tx.query<{ id: string; name: string; mime: AttachmentType; size: number }>(`
                SELECT id, name, mime, size FROM splitdvide_private.attachments
                WHERE group_id = $1 AND id = ANY($3::text[])
                  AND (entry_id = $4 OR (entry_id IS NULL AND uploaded_by = $2))
              `, [command.groupId, actorId, ids, entryId]);
          const byId = new Map(rows.map(row => [row.id, row]));
          if (ids.length !== rows.length || command.attachments.some(item => !byId.has(item.id))) {
            throw new LedgerError('invalid');
          }
          const resolved: ExpenseAttachment[] = ids.map(id => {
            const row = byId.get(id)!;
            return { id: row.id, name: row.name, type: row.mime, size: row.size };
          });
          executable = { ...command, attachments: resolved };
        }
        const people = (command.type === 'createGroup' || command.type === 'addPeople') && command.peerIds
          ? await resolvePeople(tx, actorId, command.type === 'createGroup' ? null : command.groupId, command.peerIds)
          : { friends: [], invitations: [] };
        const recipients = people.friends.length + people.invitations.length;
        if (recipients) await rateLimit(tx, 'group-invitations:' + actorId, 60, 3600, recipients);
        const linked = people.friends.map(friend => friend.accountId);
        let changed: Ledger;
        try {
          // Create IDs match the client navigation contract; other IDs must be unique even
          // when two actors reuse the same operation ID within one group.
          changed = apply(before, executable, command.type === 'createGroup' ? operationId : randomUUID(),
            people.friends.map(friend => friend.name));
        } catch {
          throw new LedgerError('invalid');
        }
        if (command.type === 'createGroup') {
          const group = changed.groups[0];
          const [inserted] = await tx.query<{ id: string }>(`
            INSERT INTO splitdvide_private.groups (id, name, theme, currency, members_can_add, members_can_edit)
            VALUES ($1, $2, $3, $4, $5, $6)
            ON CONFLICT (id) DO NOTHING RETURNING id
          `, [group.id, group.name, group.theme, group.currency, group.membersCanAdd ?? false, group.membersCanEdit ?? false]);
          if (!inserted) throw new LedgerError('conflict');
          await tx.query('INSERT INTO splitdvide_private.social_profiles (account_id) VALUES ($1) ON CONFLICT DO NOTHING', [actorId]);
          await insertMembers(tx, group, 0, [actorId, ...command.names.map(() => null), ...linked]);
          await invitePeople(tx, group.id, group.viewerId, people.invitations);
        } else if (command.type === 'rename') {
          await tx.query('UPDATE splitdvide_private.accounts SET profile = $2 WHERE id = $1',
            [actorId, changed.profile]);
          await tx.query('UPDATE splitdvide_private.members SET name = $2 WHERE account_id = $1',
            [actorId, changed.profile]);
        } else if (command.type === 'deleteGroup') {
          // Fire the private revision hint while every linked member still exists.
          await advanceRevision(tx, actorId, command.groupId, command.revision);
          await deleteGroups(tx, [command.groupId]);
        } else if ('groupId' in command) {
          // The snapshot contains only the locked, authorized group in this branch.
          const group = changed.groups[0];
          // Insert linked members before advancing so the revision hint reaches them too.
          if (command.type === 'addMember' || command.type === 'addPeople') {
            await insertMembers(tx, group, before.groups[0].members.length, command.type === 'addMember' ? [null] : linked);
            await invitePeople(tx, group.id, group.viewerId, people.invitations);
          }
          await advanceRevision(tx, actorId, group.id, command.revision);
          if (command.type === 'updateGroup') {
            await tx.query('UPDATE splitdvide_private.groups SET name = $2, description = $3, photo = $4 WHERE id = $1',
              [group.id, command.name, command.description, command.photo]);
          }
          if (command.type === 'setMemberAccess') {
            await tx.query('UPDATE splitdvide_private.groups SET members_can_add = $2, members_can_edit = $3 WHERE id = $1',
              [group.id, command.membersCanAdd, group.membersCanEdit ?? false]);
            if (command.adminIds) {
              await tx.query(`
                UPDATE splitdvide_private.members SET is_admin = (id = ANY($2::text[]))
                WHERE group_id = $1 AND role = 'member' AND removed_at IS NULL AND account_id IS NOT NULL
                  AND is_admin <> (id = ANY($2::text[]))
              `, [group.id, command.adminIds]);
            }
            if (!command.membersCanAdd) await revokeDelegated(tx, group.id, null);
          } else if (command.type === 'removeMember') {
            const [removed] = await tx.query<{ id: string }>(`
              UPDATE splitdvide_private.members SET removed_at = clock_timestamp(), is_admin = false
              WHERE group_id = $1 AND id = $2 AND removed_at IS NULL RETURNING id
            `, [group.id, command.memberId]);
            if (!removed) throw new LedgerError('invalid');
            await revokeDelegated(tx, group.id, command.memberId);
            await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = $1 AND member_id = $2',
              [group.id, command.memberId]);
            await tx.query(`
              UPDATE splitdvide_private.recurring_rules SET active = false, updated_at = clock_timestamp()
              WHERE group_id = $1 AND active = true AND EXISTS (
                SELECT 1 FROM splitdvide_private.entries e, jsonb_array_elements(e.entry -> 'shares') share
                WHERE e.group_id = $1 AND e.id = recurring_rules.expense_id AND share ->> 'memberId' = $2
              )
            `, [group.id, command.memberId]);
          } else if (command.type === 'reviseExpense' || command.type === 'voidExpense' ||
              command.type === 'voidPayment' || command.type === 'setGuestPaid' ||
              (command.type === 'setExpenseSharePaid' && !command.paid)) {
            const entryId = command.type === 'setExpenseSharePaid'
              ? repaymentToUndo(expenseRepayments(before.groups[0], command.id), command)?.id
              : command.id;
            const entry = group.entries.find(candidate => candidate.id === entryId);
            if (!entry) throw new LedgerError('invalid');
            const [updated] = await tx.query<{ id: string }>(`
              UPDATE splitdvide_private.entries SET revision = $3, entry = $4::text::jsonb
              WHERE group_id = $1 AND id = $2 RETURNING id
            `, [group.id, entry.id, group.revision, JSON.stringify(entry)]);
            if (!updated) throw new LedgerError('invalid');
          } else if (command.type !== 'addMember' && command.type !== 'addPeople' &&
              (command.type !== 'updateGroup' || command.rounding !== undefined)) {
            // A combined details + rounding save emits only the owner-authored rounding event.
            const event = command.type === 'setSettlementRoute' ? group.settlement
              : command.type === 'setExpenseRounding' || command.type === 'updateGroup' ? group.expenseRounding : group.entries[0];
            await tx.query(`
              INSERT INTO splitdvide_private.entries (group_id, revision, entry) VALUES ($1, $2, $3::text::jsonb)
            `, [group.id, group.revision, JSON.stringify(event)]);
          }
          if ((command.type === 'addExpense' || command.type === 'reviseExpense') && await attachmentsAvailable(tx)) {
            const entry = group.entries.find(candidate => candidate.id ===
              (command.type === 'reviseExpense' ? command.id : group.entries[0].id));
            const ids = (entry?.kind === 'expense' ? entry.attachments ?? [] : []).map(item => item.id);
            if (command.type === 'reviseExpense') {
              await tx.query(`
                UPDATE splitdvide_private.attachments SET entry_id = NULL
                WHERE group_id = $1 AND entry_id = $2 AND NOT (id = ANY($3::text[]))
              `, [group.id, command.id, ids]);
            }
            if (ids.length) {
              const synced = await tx.query<{ id: string }>(`
                UPDATE splitdvide_private.attachments SET entry_id = $3
                WHERE group_id = $1 AND id = ANY($2::text[]) AND (entry_id IS NULL OR entry_id = $3)
                RETURNING id
              `, [group.id, ids, entry!.id]);
              if (synced.length !== ids.length) throw new LedgerError('invalid');
            }
          }
        } else if (command.type === 'addPersonal') {
          const entry = changed.personal[0];
          await tx.query(`
            INSERT INTO splitdvide_private.personal_entries (account_id, id, entry) VALUES ($1, $2, $3::text::jsonb)
          `, [actorId, entry.id, JSON.stringify(entry)]);
        } else if (command.type === 'revisePersonal' || command.type === 'settlePersonal') {
          const entry = changed.personal.find(item => item.id === command.id);
          if (!entry) throw new LedgerError('invalid');
          const [updated] = await tx.query<{ id: string }>(`
            UPDATE splitdvide_private.personal_entries SET entry = $3::text::jsonb
            WHERE account_id = $1 AND id = $2 RETURNING id
          `, [actorId, command.id, JSON.stringify(entry)]);
          if (!updated) throw new LedgerError('invalid');
        } else if (command.type === 'deletePersonal') {
          await tx.query('DELETE FROM splitdvide_private.personal_entries WHERE account_id = $1 AND id = $2',
            [actorId, command.id]);
        }
        // removeSamples is an idempotent no-op: no shared group is ever a sample.
        const ledger = await readLedger(tx, actorId, profile);
        await tx.query(`
          INSERT INTO splitdvide_private.operations (actor_id, operation_id, payload, response)
          VALUES ($1, $2, $3::text::jsonb, $4::text::jsonb)
        `, [actorId, operationId, payload, JSON.stringify(ledger)]);
        return ledger;
      });
    }),

    respond: (account, input) => safe(async () => {
      const { actorId, profile } = scope(account);
      await db.transaction(async tx => {
        const saved = await lockAccount(tx, actorId, profile);
        await rateLimit(tx, 'respond:' + actorId, 120, 3600);
        const group = await respondToInvitation(tx, actorId, saved, input);
        await advanceRevision(tx, group.author, group.id, group.revision);
      });
    }),

    issue: (account, target) => safe(async () => {
      const { actorId } = scope(account);
      const { groupId, memberId } = checkTarget(target);
      return db.transaction(async tx => {
        const { revision, delegate } = await lockInviteSlot(tx, actorId, groupId, memberId);
        await rateLimit(tx, 'invite:' + actorId, 30, 3600);
        const token = randomBytes(32).toString('base64url');
        const [invite] = await tx.query<{ expiresAt: Date }>(`
          INSERT INTO splitdvide_private.invites (group_id, member_id, token_hash, expires_at, delegated_by)
          SELECT group_id, id, $3, clock_timestamp() + interval '24 hours', $4
          FROM splitdvide_private.members WHERE group_id = $1 AND id = $2 AND account_id IS NULL AND removed_at IS NULL
          ON CONFLICT (group_id, member_id) DO UPDATE SET
            token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, delegated_by = EXCLUDED.delegated_by
          RETURNING expires_at AS "expiresAt"
        `, [groupId, memberId, tokenHash(token), delegate]);
        if (!invite) throw new LedgerError('forbidden');
        await advanceRevision(tx, actorId, groupId, revision);
        return { token, expiresAt: invite.expiresAt.toISOString() };
      });
    }),

    revoke: (account, target) => safe(async () => {
      const { actorId } = scope(account);
      const { groupId, memberId } = checkTarget(target);
      await db.transaction(async tx => {
        const { revision } = await lockInviteSlot(tx, actorId, groupId, memberId);
        await rateLimit(tx, 'invite:' + actorId, 30, 3600);
        const [deleted] = await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = $1 AND member_id = $2 RETURNING member_id',
          [groupId, memberId]);
        if (deleted) await advanceRevision(tx, actorId, groupId, revision);
      });
    }),

    claim: (account, token) => safe(async () => {
      const { actorId, profile } = scope(account);
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new LedgerError('forbidden');
      const hash = tokenHash(token);
      return db.transaction(async tx => {
        await lockAccount(tx, actorId, profile);
        await rateLimit(tx, 'claim:' + actorId, 30, 3600);
        // A live link authorizes a claim against its specific slot only.
        const [group] = await tx.query<{ id: string; revision: number }>(`
          SELECT g.id, g.revision FROM splitdvide_private.invites i
          JOIN splitdvide_private.groups g ON g.id = i.group_id
          WHERE i.token_hash = $1 AND i.expires_at > clock_timestamp()
          FOR UPDATE OF g
        `, [hash]);
        if (!group) throw new LedgerError('forbidden');
        // Recheck after acquiring the group lock: an earlier transaction may have revoked,
        // replaced, or consumed the token while this one waited.
        const [member] = await tx.query<{ id: string }>(`
          UPDATE splitdvide_private.members m SET account_id = $1
          FROM splitdvide_private.invites i
          WHERE i.group_id = $2 AND i.token_hash = $3 AND i.expires_at > clock_timestamp()
            AND m.group_id = i.group_id AND m.id = i.member_id AND m.account_id IS NULL AND m.removed_at IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM splitdvide_private.members other
              WHERE other.group_id = $2 AND other.account_id = $1
            )
          RETURNING m.id
        `, [actorId, group.id, hash]);
        if (!member) throw new LedgerError('forbidden');
        await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = $1 AND member_id = $2 AND token_hash = $3',
          [group.id, member.id, hash]);
        await tx.query('INSERT INTO splitdvide_private.social_profiles (account_id) VALUES ($1) ON CONFLICT DO NOTHING', [actorId]);
        await tx.query('DELETE FROM splitdvide_private.group_invitations WHERE group_id = $1 AND recipient = $2',
          [group.id, actorId]);
        await advanceRevision(tx, actorId, group.id, group.revision);
        return readLedger(tx, actorId, profile);
      });
    }),

    putAttachment: (account, groupId, file) => safe(async () => {
      const { actorId } = scope(account);
      if (typeof groupId !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(groupId)) throw new LedgerError('invalid');
      if (typeof file?.name !== 'string' || !file.name || file.name.length > 120 || !isDatabaseText(file.name) ||
          !attachmentTypes.includes(file.mime) || !(file.bytes instanceof Uint8Array) ||
          file.bytes.byteLength < 1 || file.bytes.byteLength > MAX_ATTACHMENT_BYTES ||
          sniffAttachmentType(file.bytes) !== file.mime) throw new LedgerError('invalid');
      return db.transaction(async tx => {
        if (!await attachmentsAvailable(tx)) throw new LedgerError('disabled');
        await lockGroup(tx, actorId, groupId, 'member');
        await rateLimit(tx, 'upload:' + actorId, 30, 3600);
        const id = randomUUID();
        const [row] = await tx.query<{ id: string; name: string; mime: AttachmentType; size: number }>(`
          INSERT INTO splitdvide_private.attachments (id, group_id, uploaded_by, name, mime, size, bytes)
          VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, mime, size
        `, [id, groupId, actorId, file.name, file.mime, file.bytes.byteLength, Buffer.from(file.bytes)]);
        return { id: row.id, name: row.name, type: row.mime, size: row.size };
      });
    }),

    getAttachment: (account, id) => safe(async () => {
      const { actorId } = scope(account);
      if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new LedgerError('invalid');
      if (!await attachmentsAvailable(db)) throw new LedgerError('disabled');
      const [row] = await db.query<{ id: string; name: string; mime: AttachmentType; size: number; bytes: Uint8Array }>(`
        SELECT a.id, a.name, a.mime, a.size, a.bytes
        FROM splitdvide_private.attachments a
        JOIN splitdvide_private.members m ON m.group_id = a.group_id AND m.account_id = $2 AND m.removed_at IS NULL
        WHERE a.id = $1 AND (a.entry_id IS NOT NULL OR a.uploaded_by = $2)
      `, [id, actorId]);
      if (!row) throw new LedgerError('forbidden');
      return { meta: { id: row.id, name: row.name, type: row.mime, size: row.size },
        bytes: new Uint8Array(row.bytes) };
    }),

    deleteAccount: account => safe(async () => {
      const { actorId } = scope(account);
      await db.transaction(async tx => {
        await rateLimit(tx, 'delete-account:' + actorId, 5, 3600);
        // Any shared group with another active account must be left first so nobody
        // loses access to a group they still use because someone else deleted an account.
        const shared = await tx.query<{ id: string }>(`
          SELECT DISTINCT mine.group_id AS id
          FROM splitdvide_private.members mine
          JOIN splitdvide_private.members other
            ON other.group_id = mine.group_id AND other.account_id IS NOT NULL
              AND other.account_id <> $1 AND other.removed_at IS NULL
          WHERE mine.account_id = $1 AND mine.removed_at IS NULL
          LIMIT 1
        `, [actorId]);
        if (shared.length) throw new LedgerError('shared');
        const groups = await tx.query<{ id: string }>(
          'SELECT DISTINCT group_id AS id FROM splitdvide_private.members WHERE account_id = $1 AND removed_at IS NULL',
          [actorId]);
        const ids = groups.map(row => row.id);
        await tx.query('DELETE FROM splitdvide_private.friend_invites WHERE inviter_id = $1', [actorId]);
        await tx.query('DELETE FROM splitdvide_private.friendships WHERE account_a = $1 OR account_b = $1', [actorId]);
        await tx.query('DELETE FROM splitdvide_private.reminder_queue WHERE account_id = $1', [actorId]);
        await tx.query('DELETE FROM splitdvide_private.reminder_preferences WHERE account_id = $1', [actorId]);
        if (ids.length) await deleteGroups(tx, ids);
        await tx.query('DELETE FROM splitdvide_private.recurring_rules WHERE created_by = $1', [actorId]);
        if (await attachmentsAvailable(tx)) {
          await tx.query('DELETE FROM splitdvide_private.attachments WHERE uploaded_by = $1 AND entry_id IS NULL',
            [actorId]);
        }
        // Preserve historical names in archived slots of groups we no longer belong to.
        await tx.query('UPDATE splitdvide_private.members SET account_id = NULL WHERE account_id = $1', [actorId]);
        await tx.query('DELETE FROM splitdvide_private.operations WHERE actor_id = $1', [actorId]);
        if (await personalAvailable(tx)) {
          await tx.query('DELETE FROM splitdvide_private.personal_entries WHERE account_id = $1', [actorId]);
        }
        const profiles = await tx.query<{ id: string }>(
          'SELECT id FROM splitdvide_private.social_profiles WHERE account_id = $1', [actorId]);
        if (profiles.length) {
          const profileIds = profiles.map(row => row.id);
          await tx.query(`
            DELETE FROM splitdvide_private.social_messages
            WHERE sender_id = ANY($1::uuid[]) OR peer_id = ANY($1::uuid[])
          `, [profileIds]);
          await tx.query('DELETE FROM splitdvide_private.social_devices WHERE owner_id = ANY($1::uuid[])', [profileIds]);
          await tx.query('DELETE FROM splitdvide_private.social_profiles WHERE id = ANY($1::uuid[])', [profileIds]);
        }
        await tx.query('DELETE FROM splitdvide_private.accounts WHERE id = $1', [actorId]);
      });
    }),
  };
}
