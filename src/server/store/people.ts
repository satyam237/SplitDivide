import { randomUUID } from 'node:crypto';
import type { Group } from '../../contracts/ledger';
import type { InvitationResponse } from '../../contracts/sync';
import { memberLabels } from '../../domain/membership';
import type { Person } from '../../contracts/messaging';
import { LedgerError } from '../../contracts/shared';
import type { Connection } from './store';

// Both discovery and submission use the same projection. Never match a hidden
// field, even if the user guessed it exactly. No emails, phones or auth IDs.
const profiles = `
  SELECT p.id, p.account_id, a.profile AS display_name,
    CASE WHEN p.profile #>> '{visibility,name}' = 'public' THEN a.profile END AS public_name,
    CASE WHEN p.profile #>> '{visibility,username}' = 'public' THEN p.profile ->> 'username' END AS username
  FROM splitdvide_private.social_profiles p
  JOIN splitdvide_private.accounts a ON a.id = p.account_id
  WHERE p.account_id <> $1
`;

export function searchPeople(tx: Connection, actorId: string, query: string) {
  return tx.query<Person>(`
    WITH people AS (${profiles})
    SELECT id, COALESCE(public_name, '@' || username) AS name, COALESCE(username, '') AS username
    FROM people
    WHERE strpos(lower(public_name), lower($2)) > 0 OR strpos(lower(username), lower($2)) > 0
    ORDER BY lower(username) = lower($2) DESC NULLS LAST, name, id LIMIT 20
  `, [actorId, query]);
}

type Selection = { accountId: string; name: string; friend: boolean };

export async function checkCapacity(tx: Connection, group: Group, additions: number) {
  if (group.members.length + (group.pendingCount ?? 0) + additions > 50) throw new LedgerError('invalid');
  await tx.query('DELETE FROM splitdvide_private.group_invitations WHERE group_id = $1 AND expires_at <= clock_timestamp()', [group.id]);
}

export async function insertMembers(tx: Connection, group: Group, start: number, accounts: (string | null)[]) {
  if (group.members.length - start !== accounts.length) throw new LedgerError('invalid');
  if (!accounts.length) return;
  const slots = group.members.slice(start).map((member, i) => ({ ...member, account: accounts[i] }));
  await tx.query(`
    INSERT INTO splitdvide_private.members (group_id, id, name, position, account_id, role, added_by)
    SELECT $1, member ->> 'id', member ->> 'name', $3::int + n - 1, member ->> 'account',
           CASE WHEN $3::int + n = 1 THEN 'owner' ELSE 'member' END, $4
    FROM jsonb_array_elements($2::text::jsonb) WITH ORDINALITY AS slots(member, n)
  `, [group.id, JSON.stringify(slots), start, group.viewerId === group.ownerId ? null : group.viewerId]);
}

export async function revokeDelegated(tx: Connection, groupId: string, memberId: string | null) {
  await tx.query(`
    DELETE FROM splitdvide_private.invites i USING splitdvide_private.members m
    WHERE i.group_id = $1 AND i.group_id = m.group_id AND i.delegated_by = m.id
      AND NOT m.is_admin AND ($2::text IS NULL OR i.delegated_by = $2)
  `, [groupId, memberId]);
  await tx.query(`
    DELETE FROM splitdvide_private.group_invitations i USING splitdvide_private.members m
    WHERE i.group_id = $1 AND i.group_id = m.group_id AND i.inviter = m.id AND m.role <> 'owner' AND NOT m.is_admin
      AND ($2::text IS NULL OR i.inviter = $2)
  `, [groupId, memberId]);
}

export async function respondToInvitation(tx: Connection, actorId: string, profile: string, input: InvitationResponse) {
  const cancel = input.decision === 'cancel';
  const [group] = await tx.query<{ id: string; revision: number }>(`
    SELECT g.id, g.revision FROM splitdvide_private.group_invitations i
    JOIN splitdvide_private.groups g ON g.id = i.group_id
    WHERE i.id = $1 AND (CASE WHEN $3::boolean THEN EXISTS (
      SELECT 1 FROM splitdvide_private.members m WHERE m.group_id = i.group_id AND m.account_id = $2
        AND m.removed_at IS NULL AND (m.role = 'owner' OR m.id = i.inviter)
    ) ELSE i.recipient = $2 END) FOR UPDATE OF g
  `, [input.id, actorId, cancel]);
  if (!group) throw new LedgerError('forbidden');
  // Recheck after locking: removal, revocation and acceptance race on this same group.
  const [invite] = await tx.query<{ author: string }>(`
    DELETE FROM splitdvide_private.group_invitations i USING splitdvide_private.members m,
      splitdvide_private.groups g
    WHERE i.id = $1 AND i.group_id = g.id AND m.group_id = g.id AND m.id = i.inviter
      AND i.expires_at > clock_timestamp() AND m.removed_at IS NULL AND (m.role = 'owner' OR m.is_admin OR g.members_can_add)
    RETURNING m.account_id AS author
  `, [input.id]);
  if (!invite) throw new LedgerError('forbidden');
  if (input.decision === 'join') {
    const members = await tx.query<{ name: string; same: boolean }>(`
      SELECT name, account_id = $2 AS same FROM splitdvide_private.members WHERE group_id = $1
    `, [group.id, actorId]);
    if (members.length >= 50 || members.some(m => m.same)) throw new LedgerError('conflict');
    const [name] = memberLabels(members.map(m => m.name), [profile]);
    await tx.query(`
      INSERT INTO splitdvide_private.members (group_id, id, name, position, account_id, role)
      VALUES ($1, $2, $3, $4, $5, 'member')
    `, [group.id, randomUUID(), name, members.length, actorId]);
  }
  return { ...group, author: invite.author };
}

// Resolve *the acting member's* relationships again inside the ledger write.
// Known group contacts can be invited, but only mutual friends join directly.
export async function resolvePeople(tx: Connection, actorId: string, groupId: string | null, ids: string[]) {
  const rows = await tx.query<Selection>(`
    WITH people AS (${profiles}), candidates AS (
      SELECT p.*,
        EXISTS (SELECT 1 FROM splitdvide_private.friendships f
          WHERE (f.account_a = $1 AND f.account_b = p.account_id)
             OR (f.account_b = $1 AND f.account_a = p.account_id)) AS friend,
        EXISTS (SELECT 1 FROM splitdvide_private.members me
          JOIN splitdvide_private.members them ON them.group_id = me.group_id
          WHERE me.account_id = $1 AND them.account_id = p.account_id
            AND me.removed_at IS NULL AND them.removed_at IS NULL) AS contact
      FROM people p WHERE p.id = ANY($2::uuid[])
        AND NOT EXISTS (SELECT 1 FROM splitdvide_private.members m
          WHERE m.group_id = $3 AND m.account_id = p.account_id)
        AND NOT EXISTS (SELECT 1 FROM splitdvide_private.group_invitations i
          WHERE i.group_id = $3 AND i.recipient = p.account_id AND i.expires_at > clock_timestamp())
    )
    SELECT account_id AS "accountId", friend,
      CASE WHEN friend OR contact THEN display_name ELSE COALESCE(public_name, '@' || username) END AS name
    FROM candidates
    WHERE friend OR contact OR public_name IS NOT NULL OR NULLIF(username, '') IS NOT NULL
    ORDER BY array_position($2::uuid[], id)
  `, [actorId, ids, groupId]);
  if (rows.length !== ids.length) throw new LedgerError('forbidden');
  return { friends: rows.filter(row => row.friend), invitations: rows.filter(row => !row.friend) };
}

export async function invitePeople(tx: Connection, groupId: string, inviter: string, people: Selection[]) {
  if (!people.length) return;
  await tx.query(`
    INSERT INTO splitdvide_private.group_invitations (group_id, inviter, recipient, label)
    SELECT $1, $2, person ->> 'accountId', person ->> 'name'
    FROM jsonb_array_elements($3::text::jsonb) person
  `, [groupId, inviter, JSON.stringify(people)]);
}
