import { createHash, randomBytes } from 'node:crypto';
import { personName } from '../../contracts/ledger';
import {
  socialRequestSchema, type Conversation, type Directory, type OutboundMessage, type SocialDevice,
  type SocialPeer, type SocialRequest, type SocialResponse, type StoredMessage,
} from '../../contracts/messaging';
import { LedgerError, type Account } from '../../contracts/shared';
import { privateVisibility, toPublicProfile, type AccountProfile } from '../../contracts/social';
import type { Connection, Database } from './store';
import { rateLimit } from './ratelimit';

type Profile = { id: string; profile: AccountProfile | null };

async function identify(tx: Connection, account: Account): Promise<Profile> {
  const sql = 'SELECT id, profile FROM splitdvide_private.social_profiles WHERE account_id = $1';
  const [existing] = await tx.query<Profile>(sql, [account.id]);
  if (existing) return existing;
  // Signing in on a new account can precede its first ledger command.
  await tx.query('INSERT INTO splitdvide_private.accounts (id, profile) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [account.id, account.displayName]);
  await tx.query('INSERT INTO splitdvide_private.social_profiles (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING',
    [account.id]);
  return (await tx.query<Profile>(sql, [account.id]))[0];
}

function profileOrDefault(profile: AccountProfile | null): AccountProfile {
  return profile ?? { username: '', phone: '', email: '', visibility: privateVisibility(), setupComplete: false };
}

async function directory(tx: Connection, accountId: string, self: Profile): Promise<Directory> {
  const rows = await tx.query<Profile & {
    name: string; memberships: SocialPeer['memberships']; friend: boolean;
  }>(`
    WITH peers AS (
      SELECT p.id, p.profile, a.profile AS name,
        (SELECT COALESCE(jsonb_agg(jsonb_build_object('groupId', other.group_id, 'memberId', other.id)
                                  ORDER BY other.group_id), '[]'::jsonb)
         FROM splitdvide_private.members mine
         JOIN splitdvide_private.members other ON other.group_id = mine.group_id
           AND other.account_id = a.id AND other.removed_at IS NULL
         WHERE mine.account_id = $1 AND mine.removed_at IS NULL) AS memberships,
        EXISTS (
          SELECT 1 FROM splitdvide_private.friendships f
          WHERE (f.account_a = $1 AND f.account_b = a.id) OR (f.account_b = $1 AND f.account_a = a.id)
        ) AS friend
      FROM splitdvide_private.accounts a
      JOIN splitdvide_private.social_profiles p ON p.account_id = a.id
      WHERE a.id <> $1
    )
    SELECT id, name, profile, memberships, friend FROM peers
    WHERE friend = true OR jsonb_array_length(memberships) > 0
    ORDER BY id
  `, [accountId]);
  return {
    selfId: self.id, account: profileOrDefault(self.profile),
    peers: rows.map(({ id, name, memberships, friend, profile }) => {
      const visible = toPublicProfile(profileOrDefault(profile));
      // Preserve the existing "Private" badge without exposing the underlying value.
      for (const field of ['username', 'email', 'phone'] as const) {
        if (visible.visibility[field] !== 'public') visible[field] = '';
      }
      return { id, name, memberships, profile: visible, ...(friend ? { friend: true } : {}) };
    }),
  };
}

async function createFriendInvite(tx: Connection, accountId: string) {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  // One fresh link per account keeps leaked old referral links from accumulating.
  await tx.query('DELETE FROM splitdvide_private.friend_invites WHERE inviter_id = $1 OR expires_at <= clock_timestamp()',
    [accountId]);
  const [row] = await tx.query<{ expiresAt: Date }>(`
    INSERT INTO splitdvide_private.friend_invites (token_hash, inviter_id, expires_at)
    VALUES ($1, $2, clock_timestamp() + interval '7 days')
    RETURNING expires_at AS "expiresAt"
  `, [hash, accountId]);
  return { token, expiresAt: row.expiresAt.toISOString() };
}

async function acceptFriend(tx: Connection, accountId: string, self: Profile, token: string) {
  const hash = createHash('sha256').update(token).digest('hex');
  const [invite] = await tx.query<{ inviterId: string }>(`
    SELECT inviter_id AS "inviterId" FROM splitdvide_private.friend_invites
    WHERE token_hash = $1 AND expires_at > clock_timestamp() FOR UPDATE
  `, [hash]);
  if (!invite || invite.inviterId === accountId) throw new LedgerError('forbidden');
  const [accountA, accountB] = [accountId, invite.inviterId].sort();
  await tx.query(`
    INSERT INTO splitdvide_private.friendships (account_a, account_b) VALUES ($1, $2)
    ON CONFLICT DO NOTHING
  `, [accountA, accountB]);
  await tx.query('DELETE FROM splitdvide_private.friend_invites WHERE token_hash = $1', [hash]);
  return directory(tx, accountId, self);
}

async function register(tx: Connection, selfId: string, device: SocialDevice) {
  try {
    await crypto.subtle.importKey('jwk', device.publicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch { throw new LedgerError('invalid'); }
  // Serialize registrations with sends, including simultaneous first runs in different tabs.
  await tx.query('SELECT id FROM splitdvide_private.social_profiles WHERE id = $1 FOR UPDATE', [selfId]);
  const key = JSON.stringify(device.publicKey);
  const [existing] = await tx.query<{ matches: boolean }>(`
    SELECT owner_id = $2 AND public_key = $3::text::jsonb AS matches
    FROM splitdvide_private.social_devices WHERE id = $1
  `, [device.id, selfId, key]);
  if (existing?.matches) return;
  if (existing) throw new LedgerError('conflict');
  const added = await tx.query(`
    INSERT INTO splitdvide_private.social_devices (owner_id, id, public_key)
    SELECT $1, $2, $3::text::jsonb WHERE
      (SELECT count(*) FROM splitdvide_private.social_devices WHERE owner_id = $1) < 12
    ON CONFLICT DO NOTHING RETURNING id
  `, [selfId, device.id, key]);
  if (!added.length) throw new LedgerError('conflict');
}

async function participants(tx: Connection, accountId: string, selfId: string, peerId: string, sending: boolean) {
  // Hold the claimed slots until commit. Knowing a peer ID, sharing a name or
  // having been in the same group previously is never sufficient.
  const allowed = await tx.query(`
    SELECT 1 FROM splitdvide_private.social_profiles mine
    JOIN splitdvide_private.social_profiles peer ON peer.id = $2
    WHERE mine.account_id = $1 AND peer.id <> mine.id AND (
      EXISTS (
        SELECT 1 FROM splitdvide_private.members us
        JOIN splitdvide_private.members them ON them.group_id = us.group_id AND them.account_id = peer.account_id
        WHERE us.account_id = $1 AND us.removed_at IS NULL AND them.removed_at IS NULL
      ) OR EXISTS (
        SELECT 1 FROM splitdvide_private.friendships f
        WHERE (f.account_a = $1 AND f.account_b = peer.account_id)
           OR (f.account_b = $1 AND f.account_a = peer.account_id)
      )
    ) LIMIT 1
  `, [accountId, peerId]);
  if (!allowed.length) throw new LedgerError('forbidden');
  // Stable lock order avoids A -> B and B -> A deadlocks. Device registration
  // must not change the delivery set between checking it and writing a message.
  await tx.query(`
    SELECT id FROM splitdvide_private.social_profiles WHERE id IN ($1, $2) ORDER BY id
    FOR ${sending ? 'UPDATE' : 'SHARE'}
  `, [selfId, peerId]);
  const devices = await tx.query<{ mine: boolean; id: string; publicKey: SocialDevice['publicKey'] }>(`
    SELECT owner_id = $1 AS mine, id, public_key AS "publicKey" FROM splitdvide_private.social_devices
    WHERE owner_id IN ($1, $2) ORDER BY id
  `, [selfId, peerId]);
  const ownDevices: SocialDevice[] = [];
  const peerDevices: SocialDevice[] = [];
  for (const { mine, ...device } of devices) (mine ? ownDevices : peerDevices).push(device);
  return { selfId, peerId, ownDevices, peerDevices };
}

async function send(tx: Connection, thread: Omit<Conversation, 'messages'>, message: OutboundMessage) {
  const { selfId, peerId, ownDevices, peerDevices } = thread;
  const { id, senderDeviceId, copies } = message;
  if (!ownDevices.some(device => device.id === senderDeviceId)) throw new LedgerError('forbidden');
  const params = [selfId, id, peerId, senderDeviceId, JSON.stringify(copies)];
  // A retry of a committed message still succeeds after the recipient adds a device.
  const [replay] = await tx.query<{ matches: boolean }>(`
    SELECT peer_id = $3 AND sender_device_id = $4 AND copies = $5::text::jsonb AS matches
    FROM splitdvide_private.social_messages WHERE sender_id = $1 AND id = $2
  `, params);
  if (replay?.matches) return;
  if (replay) throw new LedgerError('conflict');
  const targets = new Set([...ownDevices, ...peerDevices].map(device => device.id));
  if (!peerDevices.length || copies.length !== targets.size || copies.some(copy => !targets.delete(copy.deviceId))) {
    throw new LedgerError('conflict');
  }
  await tx.query(`
    INSERT INTO splitdvide_private.social_messages (sender_id, id, peer_id, sender_device_id, copies)
    VALUES ($1, $2, $3, $4, $5::text::jsonb)
  `, params);
}

async function history(tx: Connection, selfId: string, peerId: string) {
  const rows = await tx.query<StoredMessage>(`
    SELECT id, sender_id AS "senderId", sender_device_id AS "senderDeviceId", copies,
           to_char(sent_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "sentAt"
    FROM splitdvide_private.social_messages
    WHERE LEAST(sender_id, peer_id) = LEAST($1::uuid, $2::uuid)
      AND GREATEST(sender_id, peer_id) = GREATEST($1::uuid, $2::uuid)
    ORDER BY sent_at DESC, id DESC, sender_id DESC LIMIT 100
  `, [selfId, peerId]);
  return rows.reverse();
}

export function createSocialStore(db: Database) {
  return async (account: Account, request: SocialRequest): Promise<SocialResponse> => {
    const parsed = socialRequestSchema.safeParse(request);
    if (!parsed.success || !account.id || !personName.safeParse(account.displayName).success) throw new LedgerError('invalid');
    const input = parsed.data;
    try {
      return await db.transaction(async (tx): Promise<SocialResponse> => {
        const self = await identify(tx, account);
        switch (input.type) {
          case 'register':
            await rateLimit(tx, 'social-register:' + account.id, 30, 3600);
            await register(tx, self.id, input.device);
            return { ok: true };
          case 'profile':
            await rateLimit(tx, 'social-profile:' + account.id, 60, 3600);
            await tx.query('UPDATE splitdvide_private.social_profiles SET profile = $2::text::jsonb WHERE id = $1',
              [self.id, JSON.stringify(input.account)]);
            return directory(tx, account.id, { ...self, profile: input.account });
          case 'directory':
            return directory(tx, account.id, self);
          case 'send':
            await rateLimit(tx, 'social-send:' + account.id, 120, 60);
            await send(tx, await participants(tx, account.id, self.id, input.peerId, true), input.message);
            return { ok: true };
          case 'conversation': {
            const thread = await participants(tx, account.id, self.id, input.peerId, false);
            return { ...thread, messages: await history(tx, self.id, input.peerId) };
          }
          case 'friendInvite':
            await rateLimit(tx, 'friend-invite:' + account.id, 10, 86400);
            return createFriendInvite(tx, account.id);
          case 'acceptFriend':
            await rateLimit(tx, 'friend-accept:' + account.id, 30, 3600);
            return acceptFriend(tx, account.id, self, input.token);
        }
      });
    } catch (error) {
      if (error instanceof LedgerError) throw error;
      if (error && typeof error === 'object' && 'code' in error && error.code === '42P01') throw new LedgerError('disabled');
      console.error('[social] operation failed', error instanceof Error ? error.name : 'unknown');
      throw new LedgerError('unavailable');
    }
  };
}
