import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { MAX_ATTACHMENT_BYTES, attachmentTypes, sniffAttachmentType, type AttachmentType } from '../../contracts/attachments';
import { ledgerSchema, personName, requestSchema, type Command, type ExpenseAttachment, type Ledger } from '../../contracts/ledger';
import { LedgerError, type Account, type InviteTarget, type SharedStore } from '../../contracts/shared';
import { apply } from '../../domain/apply';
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
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'id', g.id, 'name', g.name, 'theme', g.theme, 'currency', g.currency,
               'revision', g.revision, 'sample', false, 'viewerId', viewer.id,
               'ownerId', (SELECT m.id FROM splitdvide_private.members m
                           WHERE m.group_id = g.id AND m.role = 'owner'),
               'settlement', (SELECT e.entry FROM splitdvide_private.entries e
                              WHERE e.group_id = g.id AND e.entry ->> 'kind' = 'settlementRoute'
                              ORDER BY e.revision DESC LIMIT 1),
               'inviteSlots', CASE WHEN viewer.role = 'owner' THEN COALESCE((
                 SELECT jsonb_agg(m.id ORDER BY m.position) FROM splitdvide_private.members m
                 WHERE m.group_id = g.id AND m.account_id IS NULL AND m.removed_at IS NULL
               ), '[]'::jsonb) END,
               'issuedInvites', CASE WHEN viewer.role = 'owner' THEN COALESCE((
                 SELECT jsonb_agg(jsonb_build_object('memberId', i.member_id, 'expiresAt',
                   to_char(i.expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY i.member_id)
                 FROM splitdvide_private.invites i WHERE i.group_id = g.id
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
                 WHERE e.group_id = g.id AND e.entry ->> 'kind' IS DISTINCT FROM 'settlementRoute'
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
  return ledgerSchema.parse({ ...ledger, personalEnabled: personal, attachmentsEnabled: attachments });
}

async function lockAccount(tx: Connection, id: string, profile: string) {
  await tx.query(`
    INSERT INTO splitdvide_private.accounts (id, profile) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING
  `, [id, profile]);
  // Serializes idempotency and profile/slot changes for this account across transactions.
  const [account] = await tx.query<{ profile: string }>(
    'SELECT profile FROM splitdvide_private.accounts WHERE id = $1 FOR UPDATE', [id]);
  return account.profile;
}

async function lockGroup(tx: Connection, actorId: string, groupId: string, ownerOnly: boolean) {
  const [group] = await tx.query<{ revision: number }>(`
    SELECT g.revision
    FROM splitdvide_private.groups g
    JOIN splitdvide_private.members viewer ON viewer.group_id = g.id AND viewer.account_id = $1 AND viewer.removed_at IS NULL
    WHERE g.id = $2 AND (NOT $3::boolean OR viewer.role = 'owner')
    FOR UPDATE OF g
  `, [actorId, groupId, ownerOnly]);
  if (!group) throw new LedgerError('forbidden');
  return group.revision;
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
              WHERE m.group_id = saved.group_data ->> 'id' AND m.account_id = $1 AND m.removed_at IS NULL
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
          const ownerOnly = command.type === 'addMember' || command.type === 'setSettlementRoute' || command.type === 'removeMember';
          const revision = await lockGroup(tx, actorId, command.groupId, ownerOnly);
          if (revision !== command.revision) throw new LedgerError('conflict');
          before = await readLedger(tx, actorId, profile, command.groupId);
          if (command.type === 'reviseExpense' || command.type === 'voidExpense' ||
              command.type === 'voidPayment' || command.type === 'setGuestPaid') {
            const current = before.groups[0];
            const entry = current?.entries.find(candidate => candidate.id === command.id);
            const expected = command.type === 'voidPayment' ? 'payment' : 'expense';
            if (!current || !entry || entry.kind !== expected) throw new LedgerError('invalid');
            if (command.type === 'setGuestPaid') {
              if (entry.kind !== 'expense') throw new LedgerError('invalid');
              if (entry.creatorId !== current.viewerId && entry.payerId !== current.viewerId) throw new LedgerError('forbidden');
              if (!(entry.guests ?? []).some(person => person.id === command.guestId)) throw new LedgerError('invalid');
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
                WHERE group_id = $1 AND uploaded_by = $2 AND id = ANY($3::text[])
                  AND (entry_id IS NULL OR entry_id = $4)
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
        let changed: Ledger;
        try {
          // Create IDs match the client navigation contract; other IDs must be unique even
          // when two actors reuse the same operation ID within one group.
          changed = apply(before, executable, command.type === 'createGroup' ? operationId : randomUUID());
        } catch {
          throw new LedgerError('invalid');
        }
        if (command.type === 'createGroup') {
          const group = changed.groups[0];
          const [inserted] = await tx.query<{ id: string }>(`
            INSERT INTO splitdvide_private.groups (id, name, theme, currency) VALUES ($1, $2, $3, $4)
            ON CONFLICT (id) DO NOTHING RETURNING id
          `, [group.id, group.name, group.theme, group.currency]);
          if (!inserted) throw new LedgerError('conflict');
          await tx.query(`
            INSERT INTO splitdvide_private.members (group_id, id, name, position, account_id, role)
            SELECT $1, member ->> 'id', member ->> 'name', position - 1,
                   CASE WHEN position = 1 THEN $3::text END,
                   CASE WHEN position = 1 THEN 'owner' ELSE 'member' END
            FROM jsonb_array_elements($2::text::jsonb) WITH ORDINALITY AS slots(member, position)
          `, [group.id, JSON.stringify(group.members), actorId]);
        } else if (command.type === 'rename') {
          await tx.query('UPDATE splitdvide_private.accounts SET profile = $2 WHERE id = $1',
            [actorId, changed.profile]);
          await tx.query('UPDATE splitdvide_private.members SET name = $2 WHERE account_id = $1',
            [actorId, changed.profile]);
        } else if ('groupId' in command) {
          // The snapshot contains only the locked, authorized group in this branch.
          const group = changed.groups[0];
          await advanceRevision(tx, actorId, group.id, command.revision);
          if (command.type === 'addMember') {
            const member = group.members[group.members.length - 1];
            await tx.query(`
              INSERT INTO splitdvide_private.members (group_id, id, name, position, role)
              VALUES ($1, $2, $3, $4, 'member')
            `, [group.id, member.id, member.name, group.members.length - 1]);
          } else if (command.type === 'removeMember') {
            const [removed] = await tx.query<{ id: string }>(`
              UPDATE splitdvide_private.members SET removed_at = clock_timestamp()
              WHERE group_id = $1 AND id = $2 AND removed_at IS NULL RETURNING id
            `, [group.id, command.memberId]);
            if (!removed) throw new LedgerError('invalid');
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
              command.type === 'voidPayment' || command.type === 'setGuestPaid') {
            const entry = group.entries.find(candidate => candidate.id === command.id);
            if (!entry) throw new LedgerError('invalid');
            const [updated] = await tx.query<{ id: string }>(`
              UPDATE splitdvide_private.entries SET revision = $3, entry = $4::text::jsonb
              WHERE group_id = $1 AND id = $2 RETURNING id
            `, [group.id, command.id, group.revision, JSON.stringify(entry)]);
            if (!updated) throw new LedgerError('invalid');
          } else {
            // Route changes are append-only, owner-authored events, not financial entries.
            // The group revision lock and commit hint cover both kinds of writes.
            const event = command.type === 'setSettlementRoute' ? group.settlement : group.entries[0];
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

    issue: (account, target) => safe(async () => {
      const { actorId } = scope(account);
      const { groupId, memberId } = checkTarget(target);
      return db.transaction(async tx => {
        const revision = await lockGroup(tx, actorId, groupId, true);
        await rateLimit(tx, 'invite:' + actorId, 30, 3600);
        const token = randomBytes(32).toString('base64url');
        const [invite] = await tx.query<{ expiresAt: Date }>(`
          INSERT INTO splitdvide_private.invites (group_id, member_id, token_hash, expires_at)
          SELECT group_id, id, $3, clock_timestamp() + interval '24 hours'
          FROM splitdvide_private.members WHERE group_id = $1 AND id = $2 AND account_id IS NULL AND removed_at IS NULL
          ON CONFLICT (group_id, member_id) DO UPDATE SET
            token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at
          RETURNING expires_at AS "expiresAt"
        `, [groupId, memberId, tokenHash(token)]);
        if (!invite) throw new LedgerError('forbidden');
        await advanceRevision(tx, actorId, groupId, revision);
        return { token, expiresAt: invite.expiresAt.toISOString() };
      });
    }),

    revoke: (account, target) => safe(async () => {
      const { actorId } = scope(account);
      const { groupId, memberId } = checkTarget(target);
      await db.transaction(async tx => {
        const revision = await lockGroup(tx, actorId, groupId, true);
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
        // The invite is the sole capability to lock a group before membership exists.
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
              WHERE other.group_id = $2 AND other.account_id = $1 AND other.removed_at IS NULL
            )
          RETURNING m.id
        `, [actorId, group.id, hash]);
        if (!member) throw new LedgerError('forbidden');
        await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = $1 AND member_id = $2 AND token_hash = $3',
          [group.id, member.id, hash]);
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
        await lockGroup(tx, actorId, groupId, false);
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
        await tx.query('DELETE FROM splitdvide_private.recurring_rules WHERE created_by = $1 OR group_id = ANY($2::text[])',
          [actorId, ids]);
        if (ids.length) {
          if (await attachmentsAvailable(tx)) {
            await tx.query('DELETE FROM splitdvide_private.attachments WHERE group_id = ANY($1::text[])', [ids]);
          }
          await tx.query('DELETE FROM splitdvide_private.entries WHERE group_id = ANY($1::text[])', [ids]);
          await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = ANY($1::text[])', [ids]);
          await tx.query('DELETE FROM splitdvide_private.members WHERE group_id = ANY($1::text[])', [ids]);
          await tx.query('DELETE FROM splitdvide_private.groups WHERE id = ANY($1::text[])', [ids]);
        }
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
