import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair } from '../../client/crypto';
import type { Command } from '../../contracts/ledger';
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

const write = (actor: Account, command: Command) => ledger.write(actor, { operationId: randomUUID(), command });

async function makeFriends(a: Account, b: Account) {
  const { token } = await social(a, { type: 'friendInvite' }) as { token: string };
  await social(b, { type: 'acceptFriend', token });
}

const visible = { ...privateVisibility(), username: 'public' as const };
const publicAccount = { username: 'goa_guest', email: 'secret@example.test', phone: '+91 90000 00009',
  visibility: visible, setupComplete: true };

describe('group settings', () => {
  it('keeps editing, adding people and admin rights independent and scoped to joined accounts', async () => {
    const { groupId, memberId } = await connect();
    const group = (await ledger.read(owner)).groups[0];
    expect(group.adminCandidates).toEqual([memberId]);
    expect(group.membersCanEdit).toBe(false);
    const access = { type: 'setMemberAccess' as const, groupId, revision: group.revision, membersCanAdd: false, membersCanEdit: true };
    const edit = { type: 'updateGroup' as const, groupId, revision: group.revision, name: 'Goa', description: 'Beach', photo: null };
    await expect(write(guest, edit)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(write(owner, { ...access, adminIds: [group.members[2].id] })).rejects.toMatchObject({ code: 'invalid' });
    const { groups: [allowed] } = await write(owner, access);
    await expect(write(outsider, { ...edit, revision: allowed.revision })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(write(guest, { type: 'addMember', groupId, revision: allowed.revision, name: 'A' }))
      .rejects.toMatchObject({ code: 'forbidden' });
    const { groups: [edited] } = await write(guest, { ...edit, revision: allowed.revision });
    expect(edited).toMatchObject({ name: 'Goa', description: 'Beach', adminCandidates: null });
    const both = { ...access, membersCanAdd: true, revision: edited.revision };
    await write(owner, both);
    const revision = edited.revision + 1;
    await expect(write(guest, { ...both, revision, adminIds: [memberId] })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(write(guest, { type: 'deleteGroup', groupId, revision })).rejects.toMatchObject({ code: 'forbidden' });
    await write(owner, { ...access, revision, membersCanEdit: false });
    await expect(write(guest, { ...edit, revision: revision + 1 })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('saves group details and rounding in one revision without delegating rounding to editors or admins', async () => {
    const { groupId, memberId } = await connect();
    const { revision } = (await ledger.read(owner)).groups[0];
    const access = { type: 'setMemberAccess' as const, groupId, membersCanAdd: false, membersCanEdit: true };
    await write(owner, { ...access, revision });
    const edit = { type: 'updateGroup' as const, groupId, name: 'Goa', description: 'Beach', photo: null, rounding: 'up' as const };
    await expect(write(guest, { ...edit, revision: revision + 1 })).rejects.toMatchObject({ code: 'forbidden' });
    await write(owner, { ...access, revision: revision + 1, adminIds: [memberId] });
    await expect(write(guest, { ...edit, revision: revision + 2 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(write(guest, { type: 'setExpenseRounding', groupId, revision: revision + 2, mode: 'up' }))
      .rejects.toMatchObject({ code: 'forbidden' });
    await write(owner, { ...edit, revision: revision + 2 });
    expect((await ledger.read(guest)).groups[0]).toMatchObject({
      name: 'Goa', description: 'Beach', revision: revision + 3, entries: [], expenseRounding: { mode: 'up' },
    });
  });

  it('lets only the creator appoint admins and immediately revokes admin access and links on demotion', async () => {
    const { groupId, memberId } = await connect();
    const { revision } = (await ledger.read(owner)).groups[0];
    const access = { type: 'setMemberAccess' as const, groupId, membersCanAdd: false, membersCanEdit: false };
    const { groups: [promoted] } = await write(owner, { ...access, revision, adminIds: [memberId] });
    expect(promoted.adminIds).toEqual([memberId]);
    await expect(write(guest, { ...access, revision: promoted.revision, adminIds: [] })).rejects.toMatchObject({ code: 'forbidden' });
    const { groups: [added] } = await write(guest, { type: 'addMember', groupId, revision: promoted.revision, name: 'Sam' });
    const slot = { groupId, memberId: added.members[3].id };
    const { token } = await ledger.issue(guest, slot);
    const { groups: [changed] } = await write(guest, { ...access, revision: added.revision + 1, membersCanEdit: true });
    expect(changed.membersCanEdit).toBe(true);
    expect(changed.issuedInvites).toHaveLength(1);
    const { groups: [demoted] } = await write(owner, { ...access, revision: changed.revision, adminIds: [] });
    await expect(ledger.claim(outsider, token)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(write(guest, { ...access, revision: demoted.revision })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(write(guest, { type: 'deleteGroup', groupId, revision: demoted.revision })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('removes pending invitations on creator deletion and never replays a deleted ledger', async () => {
    const { selfId } = await social(guest, { type: 'profile', account: publicAccount }) as Directory;
    const create = { operationId: randomUUID(), command: { type: 'createGroup' as const, name: 'Trip', theme: 'trip' as const,
      names: ['Sam'], peerIds: [selfId] } };
    const { groups: [group] } = await ledger.write(owner, create);
    const { token } = await ledger.issue(owner, { groupId: group.id, memberId: group.members[1].id });
    const other = await write(owner, { type: 'createGroup', name: 'Other', theme: 'home', names: [] });
    const remove = { type: 'deleteGroup' as const, groupId: group.id, revision: group.revision };
    await expect(write(owner, remove)).rejects.toMatchObject({ code: 'conflict' });
    const deletion = { operationId: randomUUID(), command: { ...remove, revision: group.revision + 1 } };
    const result = await ledger.write(owner, deletion);
    expect(result.groups.map(g => g.id)).toEqual([other.groups[0].id]);
    expect(await ledger.write(owner, deletion)).toEqual(result);
    expect((await ledger.read(guest)).groupInvites).toBeUndefined();
    await expect(ledger.claim(outsider, token)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ledger.write(owner, create)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('choosing real group members', () => {
  it('links friends on create, keeps manual slots, rejects unknown, self, duplicate and over-cap selections', async () => {
    await makeFriends(owner, guest);
    const { selfId, peers: [friend] } = await directory(owner);
    const hidden = await directory(outsider);
    const create = { type: 'createGroup' as const, name: 'Holiday', theme: 'trip' as const, names: ['Rahul'] };
    for (const peerIds of [[selfId], [friend.id, hidden.selfId], [friend.id, friend.id], [randomUUID()]]) {
      await expect(write(owner, { ...create, peerIds })).rejects.toBeInstanceOf(Error);
    }
    await expect(write(owner, { ...create, names: Array.from({ length: 49 }, (_, i) => 'Name' + i),
      peerIds: [friend.id] })).rejects.toMatchObject({ code: 'invalid' });
    expect((await ledger.read(guest)).groups).toHaveLength(0);
    const { groups: [group] } = await write(owner, { ...create, peerIds: [friend.id] });
    expect(group.members.map(m => m.name)).toEqual(['Satyam', 'Rahul', 'Rahul (2)']);
    expect(group.inviteSlots).toEqual([group.members[1].id]);
    expect(group.membersCanAdd).toBe(false);
    expect(JSON.stringify(group)).not.toContain(guest.id);
    expect((await ledger.read(guest)).groups[0].viewerId).toBe(group.members[2].id);
    expect((await ledger.read(outsider)).groups).toEqual([]);
    await expect(write(owner, { type: 'addPeople', groupId: group.id, revision: 0, peerIds: [friend.id] }))
      .rejects.toMatchObject({ code: 'forbidden' });
    expect((await ledger.read(owner)).groups[0].revision).toBe(0);
  });

  it('only matches public fields, rechecks visibility and requires the addressed account to join', async () => {
    const { selfId } = await social(guest, { type: 'profile', account: publicAccount }) as Directory;
    const find = (query: string) => social(owner, { type: 'searchPeople', query });
    expect(await find('GoA_')).toEqual([{ id: selfId, name: '@goa_guest', username: 'goa_guest' }]);
    for (const query of ['Rahul', 'secret', '90000', '%%']) expect(await find(query)).toEqual([]);
    expect(await social(guest, { type: 'searchPeople', query: 'goa' })).toEqual([]);
    await expect(social(owner, { type: 'friendRequest', action: 'send', peerId: selfId }))
      .rejects.toMatchObject({ code: 'forbidden' });
    const create = { type: 'createGroup' as const, name: 'Holiday', theme: 'trip' as const, names: [], peerIds: [selfId] };
    await social(guest, { type: 'profile', account: { ...publicAccount, visibility: privateVisibility() } });
    await expect(write(owner, create)).rejects.toMatchObject({ code: 'forbidden' });
    await social(guest, { type: 'profile', account: publicAccount });
    const { groups: [group] } = await write(owner, create);
    expect(group.members).toHaveLength(1);
    const [invite] = group.pendingInvites!;
    expect(invite.name).toBe('@goa_guest');
    expect((await ledger.read(guest)).groups).toHaveLength(0);
    expect((await ledger.read(guest)).groupInvites).toMatchObject([{ id: invite.id, groupName: 'Holiday', inviter: 'Satyam' }]);
    expect((await directory(owner)).peers).toHaveLength(0);
    const join = { action: 'respond' as const, decision: 'join' as const, id: invite.id };
    await expect(ledger.respond(outsider, join)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ledger.respond(owner, join)).rejects.toMatchObject({ code: 'forbidden' });
    await ledger.respond(guest, join);
    await expect(ledger.respond(guest, join)).rejects.toMatchObject({ code: 'forbidden' });
    const joined = (await ledger.read(guest)).groups[0];
    expect(joined.members[1]).toMatchObject({ name: 'Rahul', id: joined.viewerId });
    expect((await ledger.read(owner)).groups[0].pendingInvites).toEqual([]);
    expect((await directory(owner)).peers[0].friend).toBeUndefined();
  });

  it('allows an invite-link member to add their own friend only while enabled; owner controls removal and links', async () => {
    const { groupId } = await connect();
    await makeFriends(guest, outsider);
    const friendId = (await directory(outsider)).selfId;
    const group = (await ledger.read(guest)).groups[0];
    const add = { type: 'addPeople' as const, groupId, revision: group.revision, peerIds: [friendId] };
    await expect(write(guest, add)).rejects.toMatchObject({ code: 'forbidden' });
    const access = { type: 'setMemberAccess' as const, groupId, membersCanAdd: true, revision: group.revision };
    await expect(write(guest, access)).rejects.toMatchObject({ code: 'forbidden' });
    const { groups: [enabled] } = await write(owner, access);
    await expect(write(guest, add)).rejects.toMatchObject({ code: 'conflict' });
    await expect(write(outsider, { ...add, revision: enabled.revision })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ledger.issue(guest, { groupId, memberId: group.members[2].id })).rejects.toMatchObject({ code: 'forbidden' });
    const { groups: [added] } = await write(guest, { ...add, revision: enabled.revision });
    expect((await ledger.read(outsider)).groups[0].viewerId).toBe(added.members[3].id);
    expect(added.entries).toEqual(group.entries);
    expect((await directory(owner)).peers.find(p => p.id === friendId)?.friend).toBeUndefined();
    await expect(write(guest, { type: 'removeMember', groupId, revision: added.revision, memberId: added.members[3].id }))
      .rejects.toMatchObject({ code: 'forbidden' });
    const { groups: [named] } = await write(guest, { type: 'addMember', groupId, revision: added.revision, name: 'Sam' });
    expect(named.inviteSlots).toEqual([named.members[4].id]);
    const target = { groupId, memberId: named.members[4].id };
    const { token } = await ledger.issue(guest, target);
    await write(owner, { ...access, revision: named.revision + 1, membersCanAdd: false });
    await expect(ledger.claim({ id: 'sam', displayName: 'Sam' }, token)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ledger.issue(guest, target)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('clears pending invitations on decline, owner cancellation, permission changes and inviter removal', async () => {
    await makeFriends(owner, guest);
    const guestId = (await directory(guest)).selfId;
    const { selfId } = await social(outsider, { type: 'profile', account: publicAccount }) as Directory;
    const { groups: [group] } = await write(owner, { type: 'createGroup', name: 'Trip', theme: 'trip',
      names: [], peerIds: [guestId], membersCanAdd: true });
    const groupId = group.id;
    const revision = async () => (await ledger.read(guest)).groups[0].revision;
    const invite = async () => {
      const { groups: [current] } = await write(guest, { type: 'addPeople', groupId, revision: await revision(), peerIds: [selfId] });
      return current.pendingInvites![0].id;
    };
    await ledger.respond(outsider, { action: 'respond', decision: 'decline', id: await invite() });
    await ledger.respond(owner, { action: 'respond', decision: 'cancel', id: await invite() });
    const id = await invite();
    const [pending] = (await ledger.read(owner)).groups[0].pendingInvites!;
    expect(pending).toEqual({ id, inviter: group.members[1].id });
    await write(owner, { type: 'setMemberAccess', groupId, revision: await revision(), membersCanAdd: false });
    await expect(ledger.respond(outsider, { action: 'respond', decision: 'join', id })).rejects.toMatchObject({ code: 'forbidden' });
    await write(owner, { type: 'setMemberAccess', groupId, revision: await revision(), membersCanAdd: true });
    await invite();
    await write(owner, { type: 'removeMember', groupId, revision: await revision(), memberId: group.members[1].id });
    expect((await ledger.read(outsider)).groupInvites).toBeUndefined();
    expect((await ledger.read(guest)).groups).toHaveLength(0);
  });

  it('reserves space once across retries, releases expired invitations and never changes past splits', async () => {
    const { selfId } = await social(guest, { type: 'profile', account: publicAccount }) as Directory;
    const request = { operationId: randomUUID(), command: { type: 'createGroup' as const, name: 'Trip',
      theme: 'trip' as const, names: Array.from({ length: 48 }, (_, i) => 'Member ' + i), peerIds: [selfId] } };
    const { groups: [group] } = await ledger.write(owner, request);
    expect((await ledger.write(owner, request)).groups[0].pendingInvites).toEqual(group.pendingInvites);
    const groupId = group.id;
    const id = group.pendingInvites![0].id;
    const manual = { type: 'addMember' as const, name: 'Sam', groupId, revision: group.revision };
    await expect(write(owner, manual)).rejects.toMatchObject({ code: 'invalid' });
    await db.exec(`RESET ROLE; UPDATE splitdvide_private.group_invitations SET expires_at = now() - interval '1 hour';
      SET ROLE splitdvide_runtime`);
    await expect(ledger.respond(guest, { action: 'respond', decision: 'join', id })).rejects.toMatchObject({ code: 'forbidden' });
    expect((await ledger.read(owner)).groups[0].pendingCount).toBe(0);
    const { groups: [billed] } = await write(owner, { type: 'addExpense', groupId, revision: group.revision,
      date: '2026-07-15', description: 'Tea', category: 'Food', amount: 4900, payerId: group.viewerId,
      method: 'equal', shares: group.members.map(m => ({ memberId: m.id, amount: 0 })) });
    await makeFriends(owner, guest);
    const add = { operationId: randomUUID(), command: { type: 'addPeople' as const, groupId, revision: billed.revision, peerIds: [selfId] } };
    await ledger.write(owner, add);
    await ledger.write(owner, add);
    const joined = (await ledger.read(guest)).groups[0];
    expect(joined.members).toHaveLength(50);
    expect(joined.entries).toEqual(billed.entries);
  });

  it('makes a direct friendship only after both active group members agree', async () => {
    const { groupId, memberId } = await connect();
    const { selfId: guestId } = await directory(guest);
    const { selfId: ownerId } = await directory(owner);
    const send = { type: 'friendRequest' as const, peerId: guestId, action: 'send' as const };
    await expect(social(owner, { ...send, action: 'accept' })).rejects.toMatchObject({ code: 'forbidden' });
    const sent = await social(owner, send) as Directory;
    expect(sent.peers[0].request).toBe('sent');
    expect((await directory(guest)).peers[0].request).toBe('received');
    await social(guest, { ...send, peerId: ownerId, action: 'dismiss' });
    expect((await directory(owner)).peers[0].request).toBeUndefined();
    await social(owner, send);
    await social(guest, { ...send, peerId: ownerId, action: 'accept' });
    await write(owner, { type: 'removeMember', groupId, memberId, revision: (await ledger.read(owner)).groups[0].revision });
    expect((await directory(owner)).peers[0]).toMatchObject({ friend: true, memberships: [], id: guestId });
    expect((await directory(guest)).peers[0]).toMatchObject({ friend: true, memberships: [], id: ownerId });
    await expect(social(owner, send)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('shared social privacy and delivery with the restricted runtime role', () => {
  it('returns only real shared memberships and redacts private fields before returning peer data', async () => {
    const { selfId } = await directory(owner);
    const account = { username: 'rahul.dev', description: 'Weekend cook.', email: 'secret@example.test', phone: '+91 90000 00009',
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
      profile: { username: 'rahul.dev', description: 'Weekend cook.', email: '', phone: '' } });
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
    const status = { type: 'friendInviteStatus' as const, token: invite.token };
    const accept = { type: 'acceptFriend' as const, token: invite.token };
    await expect(social(owner, status)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(social(guest, status)).resolves.toEqual({ alreadyAdded: false });
    expect((await directory(guest)).peers).toEqual([]);
    await expect(social(guest, accept)).resolves.toEqual({ alreadyAdded: false });
    expect((await directory(guest)).peers).toEqual([
      expect.objectContaining({ name: 'Satyam', friend: true, memberships: [] }),
    ]);
    await expect(social(guest, status)).resolves.toEqual({ alreadyAdded: true });
    await expect(social(guest, accept)).resolves.toEqual({ alreadyAdded: true });
    await expect(social(outsider, status)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(social(outsider, accept)).rejects.toMatchObject({ code: 'forbidden' });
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

  it('does not use a fresh link when the accounts are already friends', async () => {
    const { token: original } = await social(owner, { type: 'friendInvite' }) as { token: string };
    await social(guest, { type: 'acceptFriend', token: original });
    const { token } = await social(owner, { type: 'friendInvite' }) as { token: string };
    await expect(social(guest, { type: 'friendInviteStatus', token: original })).resolves.toEqual({ alreadyAdded: true });
    await expect(social(guest, { type: 'friendInviteStatus', token })).resolves.toEqual({ alreadyAdded: true });
    await expect(social(guest, { type: 'acceptFriend', token })).resolves.toEqual({ alreadyAdded: true });
    await expect(social(outsider, { type: 'acceptFriend', token })).resolves.toEqual({ alreadyAdded: false });
  });

  it('rejects expired and superseded links', async () => {
    const { token: old } = await social(owner, { type: 'friendInvite' }) as { token: string };
    const { token } = await social(owner, { type: 'friendInvite' }) as { token: string };
    await expect(social(guest, { type: 'friendInviteStatus', token: old })).rejects.toMatchObject({ code: 'forbidden' });
    await social(guest, { type: 'acceptFriend', token });
    await db.exec("UPDATE splitdvide_private.friend_invites SET expires_at = clock_timestamp() - interval '1 second'");
    await expect(social(guest, { type: 'friendInviteStatus', token })).rejects.toMatchObject({ code: 'forbidden' });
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
      for (const table of ['social_profiles', 'social_devices', 'social_messages', 'friend_requests', 'group_invitations']) {
        await expect(db.query('SELECT * FROM splitdvide_private.' + table)).rejects.toMatchObject({ code: '42501' });
      }
    }
  });
});
