import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair } from '../../client/crypto';
import type { Account } from '../../contracts/shared';
import type { Conversation, Directory, OutboundMessage, SocialDevice } from '../../contracts/messaging';
import { privateVisibility } from '../../contracts/social';
import { createSharedStore, type Connection } from './store';
import { createSocialStore } from './social';

const owner = { id: 'satyam-account', displayName: 'Satyam' };
const guest = { id: 'rahul-account', displayName: 'Rahul' };
const outsider = { id: 'another-rahul', displayName: 'Rahul' };
let db: PGlite;
let social: ReturnType<typeof createSocialStore>;
let ledger: ReturnType<typeof createSharedStore>;

beforeAll(async () => {
  db = await PGlite.create({ serializers: { [types.JSONB]: value => JSON.stringify(value) } });
  await db.exec(await readFile(new URL('../../../db/test_supabase_fixture.sql', import.meta.url), 'utf8'));
  const directory = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  const connection = (client: Pick<PGlite, 'query'>): Connection => ({
    query: async <Row extends object>(sql: string, params?: Parameters<Connection['query']>[1]) =>
      (await client.query<Row>(sql, params)).rows,
  });
  social = createSocialStore({ ...connection(db), transaction: fn => db.transaction(tx => fn(connection(tx))) });
  ledger = createSharedStore({ ...connection(db), transaction: fn => db.transaction(tx => fn(connection(tx))) });
}, 30_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('RESET ROLE; TRUNCATE splitdvide_private.accounts, splitdvide_private.groups, splitdvide_private.rate_limits CASCADE; SET ROLE splitdvide_runtime');
});

async function directory(account: Account) {
  return await social(account, { type: 'directory' }) as Directory;
}

async function connect() {
  const { groups: [group] } = await ledger.write(owner, {
    operationId: randomUUID(), command: { type: 'createGroup', name: 'Trip', theme: 'trip', names: ['Rahul', 'Mina'] },
  });
  const target = { groupId: group.id, memberId: group.members[1].id };
  const { token } = await ledger.issue(owner, target);
  await ledger.claim(guest, token);
  return target;
}

async function device(): Promise<SocialDevice> {
  const { publicKey } = await generateKeyPair();
  return { id: randomUUID(), publicKey: { kty: 'EC', crv: 'P-256', x: publicKey.x!, y: publicKey.y! } };
}

async function register(account: Account) {
  const key = await device();
  await social(account, { type: 'register', device: key });
  return key;
}

function message(from: SocialDevice, ...others: SocialDevice[]): OutboundMessage {
  return {
    id: randomUUID(), senderDeviceId: from.id,
    copies: [from, ...others].map(({ id }) => ({
      deviceId: id, iv: randomBytes(12).toString('base64'), ciphertext: randomBytes(28).toString('base64'),
    })),
  };
}

describe('shared social privacy and delivery with the restricted runtime role', () => {
  it('returns only real shared memberships and redacts private fields before returning peer data', async () => {
    const { selfId } = await directory(owner);
    const account = { username: 'rahul.dev', email: 'secret@example.test', phone: '+91 90000 00009',
      visibility: { ...privateVisibility(), username: 'public' as const }, setupComplete: true };
    const saved = await social(guest, { type: 'profile', account }) as Directory;
    expect(saved.account).toEqual(account);
    expect((await directory(owner)).peers).toEqual([]);
    expect((await directory(outsider)).peers).toEqual([]);
    const membership = await connect();
    const view = await directory(owner);
    expect(view.selfId).toBe(selfId);
    expect(view.peers).toHaveLength(1);
    expect(view.peers[0]).toMatchObject({ id: saved.selfId, memberships: [membership],
      profile: { username: 'rahul.dev', email: '', phone: '' } });
    for (const secret of [guest.id, owner.id, account.email, account.phone]) expect(JSON.stringify(view)).not.toContain(secret);
    expect((await directory(guest)).account).toEqual(account);
    expect((await directory(outsider)).peers).toEqual([]);
    await social(guest, { type: 'profile', account: { ...account, visibility: privateVisibility() } });
    expect(JSON.stringify(await directory(owner))).not.toContain(account.username);
  });

  it('creates single-use friend referral links and allows direct friends to chat without a shared group', async () => {
    await social(owner, { type: 'directory' });
    const guestDirectory = await social(guest, { type: 'directory' }) as Directory;
    const invite = await social(owner, { type: 'friendInvite' }) as { token: string; expiresAt: string };
    expect(invite.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Date(invite.expiresAt).getTime()).toBeGreaterThan(Date.now());
    const accepted = await social(guest, { type: 'acceptFriend', token: invite.token }) as Directory;
    expect(accepted.peers).toHaveLength(1);
    expect(accepted.peers[0]).toMatchObject({ name: 'Satyam', friend: true, memberships: [] });
    await expect(social(guest, { type: 'acceptFriend', token: invite.token })).rejects.toMatchObject({ code: 'forbidden' });
    const ownerView = await directory(owner);
    expect(ownerView.peers).toHaveLength(1);
    expect(ownerView.peers[0]).toMatchObject({ name: 'Rahul', friend: true, memberships: [] });
    const outsiderView = await directory(outsider);
    expect(outsiderView.peers).toEqual([]);
    const thread = await social(owner, { type: 'conversation', peerId: guestDirectory.selfId });
    expect(thread).toMatchObject({ peerId: guestDirectory.selfId, messages: [] });
    await expect(social(outsider, { type: 'conversation', peerId: guestDirectory.selfId }))
      .rejects.toMatchObject({ code: 'forbidden' });
  });

  it('rate limits repeated friend invite creation', async () => {
    await social(owner, { type: 'directory' });
    for (let i = 0; i < 10; i += 1) await social(owner, { type: 'friendInvite' });
    await expect(social(owner, { type: 'friendInvite' })).rejects.toMatchObject({ code: 'limited' });
  });

  it('binds immutable valid public keys to one account and one device', async () => {
    const key = await register(owner);
    await expect(social(owner, { type: 'register', device: key })).resolves.toEqual({ ok: true });
    await expect(social(guest, { type: 'register', device: key })).rejects.toMatchObject({ code: 'conflict' });
    await expect(social(owner, { type: 'register', device: { ...await device(), id: key.id } }))
      .rejects.toMatchObject({ code: 'conflict' });
    await expect(social(owner, { type: 'register', device: { id: randomUUID(), publicKey: {
      ...key.publicKey, x: 'A'.repeat(43), y: 'A'.repeat(43),
    } } })).rejects.toMatchObject({ code: 'invalid' });
    for (let i = 1; i < 12; i++) await register(owner);
    await expect(register(owner)).rejects.toMatchObject({ code: 'conflict' });
    await expect(social(owner, { type: 'register', device: key })).resolves.toEqual({ ok: true });
  });

  it('persists both directions exactly once, rechecks membership and enforces the exact device set', async () => {
    const a = await register(owner);
    const b = await register(guest);
    const other = await register(outsider);
    const { selfId: ownerId } = await directory(owner);
    const { selfId: guestId } = await directory(guest);
    const send = (payload: OutboundMessage) => social(owner, { type: 'send', peerId: guestId, message: payload });
    const open = (who: Account, peerId: string) => social(who, { type: 'conversation', peerId }) as Promise<Conversation>;
    const first = message(a, b);
    await expect(send(first)).rejects.toMatchObject({ code: 'forbidden' });
    await connect();
    await expect(open(owner, ownerId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(open(outsider, guestId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(send(message(b, a))).rejects.toMatchObject({ code: 'forbidden' });
    // The transport rejects envelopes with fewer than two copies outright.
    await expect(send(message(a))).rejects.toMatchObject({ code: 'invalid' });
    await expect(send(message(a, other))).rejects.toMatchObject({ code: 'conflict' });
    await expect(send(message(a, a))).rejects.toMatchObject({ code: 'conflict' });
    await expect(send(first)).resolves.toEqual({ ok: true });
    const tablet = await register(owner);
    await expect(send(message(a, b))).rejects.toMatchObject({ code: 'conflict' });
    await expect(send(first)).resolves.toEqual({ ok: true });
    await expect(send({ ...message(a, b, tablet), id: first.id })).rejects.toMatchObject({ code: 'conflict' });
    const reply = message(b, a, tablet);
    await social(guest, { type: 'send', peerId: ownerId, message: reply });
    const sent = await open(owner, guestId);
    const received = await open(guest, ownerId);
    expect(received.peerDevices).toEqual(expect.arrayContaining([a, tablet]));
    expect(received.ownDevices).toEqual([b]);
    expect(received.messages).toEqual(sent.messages);
    expect(sent.messages).toMatchObject([{ ...first, senderId: ownerId }, { ...reply, senderId: guestId }]);
    expect(JSON.stringify(sent)).not.toContain(other.id);
    await db.query('UPDATE splitdvide_private.members SET account_id = NULL WHERE account_id = $1', [guest.id]);
    await expect(open(guest, ownerId)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(send(first)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await directory(owner)).peers).toEqual([]);
  });

  it('denies direct database access to browser roles', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec('RESET ROLE; SET ROLE ' + role);
      for (const table of ['social_profiles', 'social_devices', 'social_messages']) {
        await expect(db.query('SELECT * FROM splitdvide_private.' + table)).rejects.toMatchObject({ code: '42501' });
      }
    }
  });
});
