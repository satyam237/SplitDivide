import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ledgerSchema, personName, requestSchema, type Ledger } from '../../contracts/ledger';
import { LedgerError, type Account, type InviteTarget, type SharedStore } from '../../contracts/shared';
import { apply } from '../../domain/apply';

type Params = (string | number | boolean | null)[];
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
    // Do not surface driver diagnostics, connection details, or ledger data.
    throw new LedgerError('unavailable');
  }
}

// A single statement gives the caller a consistent, membership-scoped snapshot.
async function readLedger(db: Connection, actorId: string, profile: string, groupId: string | null = null) {
  const [ledger] = await db.query<Ledger>(`
    SELECT COALESCE((SELECT profile FROM splitdvide_private.accounts WHERE id = $1), $2) AS profile,
           COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
               'id', g.id, 'name', g.name, 'theme', g.theme, 'currency', 'INR',
               'revision', g.revision, 'sample', false, 'viewerId', viewer.id,
               'invitableIds', ARRAY(
                 SELECT m.id FROM splitdvide_private.members m
                 WHERE m.group_id = g.id AND viewer.role = 'owner' AND m.account_id IS NULL
                 ORDER BY m.position
               ),
               'members', (
                 SELECT jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name) ORDER BY m.position)
                 FROM splitdvide_private.members m WHERE m.group_id = g.id
               ),
               'entries', COALESCE((
                 SELECT jsonb_agg(e.entry ORDER BY e.revision DESC)
                 FROM splitdvide_private.entries e WHERE e.group_id = g.id
               ), '[]'::jsonb)
             ) ORDER BY g.created_at DESC, g.id)
             FROM splitdvide_private.members viewer
             JOIN splitdvide_private.groups g ON g.id = viewer.group_id
             WHERE viewer.account_id = $1 AND ($3::text IS NULL OR g.id = $3)
           ), '[]'::jsonb) AS groups
  `, [actorId, profile, groupId]);
  return ledgerSchema.parse(ledger);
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
    JOIN splitdvide_private.members viewer ON viewer.group_id = g.id AND viewer.account_id = $1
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
      SELECT 1 FROM splitdvide_private.members viewer WHERE viewer.group_id = g.id AND viewer.account_id = $1
    )
    RETURNING g.id
  `, [actorId, groupId, expected]);
  if (!updated) throw new LedgerError('conflict');
  // Postgres delivers the invalidation only on commit. No ledger data on the channel.
  await tx.query("SELECT pg_notify('splitdvide_changes', $1)", [groupSignal(groupId)]);
}

export function groupSignal(groupId: string) {
  return createHash('sha256').update('group:' + groupId).digest('hex');
}

function tokenHash(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export function createSharedStore(db: Database): SharedStore {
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
          ('description' in command && (!isDatabaseText(command.description) ||
            command.shares.some(s => s.guestName !== undefined && !isDatabaseText(s.guestName))))) throw new LedgerError('invalid');
      const payload = JSON.stringify(command);

      return db.transaction(async tx => {
        const savedProfile = await lockAccount(tx, actorId, profile);
        const [replay] = await tx.query<{ matches: boolean; response: Ledger | null }>(`
          SELECT payload = $3::jsonb AS matches, CASE WHEN NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(response -> 'groups') AS saved(group_data)
            WHERE NOT EXISTS (
              SELECT 1 FROM splitdvide_private.members m
              WHERE m.group_id = saved.group_data ->> 'id' AND m.account_id = $1
            )
          ) THEN response END AS response
          FROM splitdvide_private.operations WHERE actor_id = $1 AND operation_id = $2
        `, [actorId, operationId, payload]);
        if (replay) {
          if (!replay.matches) throw new LedgerError('invalid');
          if (!replay.response) throw new LedgerError('forbidden');
          return ledgerSchema.parse(replay.response);
        }

        let before: Ledger = { profile: savedProfile, groups: [] };
        if ('groupId' in command) {
          const revision = await lockGroup(tx, actorId, command.groupId, command.type === 'addMember');
          if (revision !== command.revision) throw new LedgerError('conflict');
          before = await readLedger(tx, actorId, profile, command.groupId);
          if (command.type === 'editExpense') {
            const group = before.groups[0];
            const expense = group.entries.find(e => e.id === command.expenseId);
            if (expense?.kind !== 'expense') throw new LedgerError('invalid');
            if (expense.creatorId !== group.viewerId) throw new LedgerError('forbidden');
            if (expense.version !== command.version) throw new LedgerError('conflict');
          }
        }
        let changed: Ledger;
        try {
          // Create IDs match the client navigation contract; other IDs must be unique even
          // when two actors reuse the same operation ID within one group.
          changed = apply(before, command, command.type === 'createGroup' ? operationId : randomUUID());
        } catch {
          throw new LedgerError('invalid');
        }
        if (command.type === 'createGroup') {
          const group = changed.groups[0];
          const [inserted] = await tx.query<{ id: string }>(`
            INSERT INTO splitdvide_private.groups (id, name, theme) VALUES ($1, $2, $3)
            ON CONFLICT (id) DO NOTHING RETURNING id
          `, [group.id, group.name, group.theme]);
          if (!inserted) throw new LedgerError('conflict');
          await tx.query(`
            INSERT INTO splitdvide_private.members (group_id, id, name, position, account_id, role)
            SELECT $1, member ->> 'id', member ->> 'name', position - 1,
                   CASE WHEN position = 1 THEN $3::text END,
                   CASE WHEN position = 1 THEN 'owner' ELSE 'member' END
            FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY AS slots(member, position)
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
          } else if (command.type === 'editExpense') {
            const revised = group.entries.find(e => e.id === command.expenseId);
            const [saved] = await tx.query(`
              UPDATE splitdvide_private.entries SET entry = $4::jsonb
              WHERE group_id = $1 AND id = $2 AND creator_id = $3
              RETURNING id
            `, [group.id, command.expenseId, group.viewerId, JSON.stringify(revised)]);
            if (!saved) throw new LedgerError('conflict');
          } else {
            await tx.query(`
              INSERT INTO splitdvide_private.entries (group_id, revision, entry) VALUES ($1, $2, $3::jsonb)
            `, [group.id, group.revision, JSON.stringify(group.entries[0])]);
          }
        }
        // removeSamples is an idempotent no-op: no shared group is ever a sample.
        const ledger = await readLedger(tx, actorId, profile);
        await tx.query(`
          INSERT INTO splitdvide_private.operations (actor_id, operation_id, payload, response)
          VALUES ($1, $2, $3::jsonb, $4::jsonb)
        `, [actorId, operationId, payload, JSON.stringify(ledger)]);
        return ledger;
      });
    }),

    issue: (account, target) => safe(async () => {
      const { actorId } = scope(account);
      const { groupId, memberId } = checkTarget(target);
      return db.transaction(async tx => {
        await lockGroup(tx, actorId, groupId, true);
        const token = randomBytes(32).toString('base64url');
        const [invite] = await tx.query<{ expiresAt: Date }>(`
          INSERT INTO splitdvide_private.invites (group_id, member_id, token_hash, expires_at)
          SELECT group_id, id, $3, clock_timestamp() + interval '24 hours'
          FROM splitdvide_private.members WHERE group_id = $1 AND id = $2 AND account_id IS NULL
          ON CONFLICT (group_id, member_id) DO UPDATE SET
            token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at
          RETURNING expires_at AS "expiresAt"
        `, [groupId, memberId, tokenHash(token)]);
        if (!invite) throw new LedgerError('forbidden');
        return { token, expiresAt: invite.expiresAt.toISOString() };
      });
    }),

    revoke: (account, target) => safe(async () => {
      const { actorId } = scope(account);
      const { groupId, memberId } = checkTarget(target);
      await db.transaction(async tx => {
        await lockGroup(tx, actorId, groupId, true);
        await tx.query('DELETE FROM splitdvide_private.invites WHERE group_id = $1 AND member_id = $2',
          [groupId, memberId]);
      });
    }),

    claim: (account, token) => safe(async () => {
      const { actorId, profile } = scope(account);
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new LedgerError('forbidden');
      const hash = tokenHash(token);
      return db.transaction(async tx => {
        await lockAccount(tx, actorId, profile);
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
            AND m.group_id = i.group_id AND m.id = i.member_id AND m.account_id IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM splitdvide_private.members other WHERE other.group_id = $2 AND other.account_id = $1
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
  };
}
