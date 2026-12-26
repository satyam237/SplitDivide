import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Command, Group, WriteRequest } from '../../contracts/ledger';
import type { Account, SharedStore } from '../../contracts/shared';
import { positions, spending } from '../../domain/money';
import { accountTopic } from '../../contracts/sync';
import { createSharedStore, type Connection } from './store';

const owner = { id: 'satyam-account', displayName: 'Satyam' };
const guest = { id: 'rahul-account', displayName: 'Rahul' };
// A matching name is not proof of membership.
const outsider = { id: 'outsider-account', displayName: 'Rahul' };
const request = (command: Command): WriteRequest => ({ operationId: randomUUID(), command });

let db: PGlite;
let store: SharedStore;

beforeAll(async () => {
  // Postgres.js JSON-encodes every JSONB parameter, including strings.
  // PGlite otherwise passes pre-serialized strings through and masks double encoding.
  db = await PGlite.create({ serializers: { [types.JSONB]: value => JSON.stringify(value) } });
  await db.exec(await readFile(new URL('../../../db/test_supabase_fixture.sql', import.meta.url), 'utf8'));
  const directory = new URL('../../../supabase/migrations/', import.meta.url);
  for (const migration of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(migration, directory), 'utf8'));
  }
  await db.exec(`
    -- Simulate unrelated permissive policies on the same Supabase project.
    CREATE POLICY unrelated_select ON realtime.messages FOR SELECT TO anon, authenticated USING (true);
    CREATE POLICY unrelated_insert ON realtime.messages FOR INSERT TO anon, authenticated WITH CHECK (true);
  `);
  const connection = (client: Pick<PGlite, 'query'>): Connection => ({
    query: async <Row extends object>(sql: string, params?: Parameters<Connection['query']>[1]) =>
      (await client.query<Row>(sql, params)).rows,
  });
  store = createSharedStore({
    ...connection(db),
    transaction: fn => db.transaction(tx => fn(connection(tx))),
  });
});

afterAll(async () => { await db?.close(); });

beforeEach(async () => {
  await db.exec('TRUNCATE splitdvide_private.accounts CASCADE');
  await db.exec('TRUNCATE splitdvide_private.groups, splitdvide_private.rate_limits CASCADE; TRUNCATE realtime.messages, auth.sessions');
});

async function startGoa() {
  const create = request({ type: 'createGroup', name: 'Goa', theme: 'trip', names: ['Rahul', 'Priya'] });
  const { groups: [group] } = await store.write(owner, create);
  expect(group.id).toBe(create.operationId);
  expect(group.sample).toBe(false);
  return group;
}

function bill(group: Group, amount: number, payerId: string, description = 'Hotel'): WriteRequest {
  return request({
    type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-15',
    description, category: 'Stay', amount, payerId, method: 'equal',
    shares: group.members.map(m => ({ memberId: m.id, amount: 0 })),
  });
}

function target(group: Group, slot: number) {
  return { groupId: group.id, memberId: group.members[slot].id };
}

async function groupFor(account: Account) {
  return (await store.read(account)).groups[0];
}

describe('shared Postgres ledger', () => {
  it('syncs owner-only rounding defaults separately from financial entries and allows overrides', async () => {
    const created = await startGoa();
    const invite = await store.issue(owner, target(created, 1));
    await store.claim(guest, invite.token);
    const before = await groupFor(owner);
    const enable = request({ type: 'setExpenseRounding', groupId: before.id, revision: before.revision, mode: 'up' });
    await db.exec('SET ROLE splitdvide_runtime');
    try {
      await expect(store.write(guest, enable)).rejects.toMatchObject({ code: 'forbidden' });
      const enabled = await store.write(owner, enable);
      expect(await store.write(owner, enable)).toEqual(enabled);
      const synced = await groupFor(guest);
      expect(synced.expenseRounding?.mode).toBe('up');
      expect(synced.entries).toEqual([]);
      const rounded = (await store.write(guest, bill(synced, 10_000, before.viewerId))).groups[0];
      expect(positions(rounded).map(person => person.net)).toEqual([6800, -3400, -3400]);
      expect((await groupFor(owner)).entries[0]).toMatchObject({ amount: 10_000, rounding: 'up', shares: [
        { amount: 3400 }, { amount: 3400 }, { amount: 3400 },
      ] });
      const next = bill(rounded, 10_000, before.viewerId).command;
      if (next.type !== 'addExpense') throw new Error('Expected expense');
      const overridden = (await store.write(guest, request({ ...next, rounding: 'none' }))).groups[0];
      expect(overridden.entries[0]).toMatchObject({ rounding: 'none', shares: [
        { amount: 3334 }, { amount: 3333 }, { amount: 3333 },
      ] });
      await store.write(owner, request({ type: 'setExpenseRounding', groupId: before.id,
        revision: overridden.revision, mode: 'none' }));
      const after = await groupFor(guest);
      expect(after.expenseRounding?.mode).toBe('none');
      expect(after.entries).toEqual(overridden.entries);
    } finally { await db.exec('RESET ROLE'); }
  });

  it('persists one owner-only route per change and validates live pass-through payments under the runtime role', async () => {
    const created = await startGoa();
    const groupId = created.id;
    const [leader, rahul, priya] = created.members.map(m => m.id);
    const invite = await store.issue(owner, target(created, 1));
    await store.claim(guest, invite.token);
    const first = (await store.write(owner, bill(await groupFor(owner), 10000, leader, 'Cab'))).groups[0];
    // Use exact shares to make the leader's net zero, including the rounding paise.
    const second = await store.write(owner, request({
      type: 'addExpense', groupId, revision: first.revision, description: 'Food', category: 'Food',
      date: '2026-01-02', amount: 20000, payerId: priya, method: 'exact',
      shares: [{ memberId: leader, amount: 6666 }, { memberId: rahul, amount: 6667 }, { memberId: priya, amount: 6667 }],
    }));
    const original = second.groups[0];
    expect(positions(original).map(p => p.net)).toEqual([0, -10000, 10000]);
    const switchOn = request({ type: 'setSettlementRoute', groupId, revision: original.revision, mode: 'leader' });
    await db.exec('TRUNCATE realtime.messages; SET ROLE splitdvide_runtime');
    try {
      await expect(store.write(guest, switchOn)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(store.write(outsider, switchOn)).rejects.toMatchObject({ code: 'forbidden' });
      const enabled = await store.write(owner, switchOn);
      expect(await store.write(owner, switchOn)).toEqual(enabled);
      const group = await groupFor(guest);
      expect(group.ownerId).toBe(leader);
      expect(group.settlement).toMatchObject({ mode: 'leader', creatorId: leader });
      expect(group.revision).toBe(original.revision + 1);
      expect(group.entries).toEqual(original.entries);
      const payment = { type: 'recordPayment' as const, groupId, revision: group.revision, from: rahul, to: leader, amount: 10000 };
      await expect(store.write(guest, request({ ...payment, revision: original.revision, to: priya })))
        .rejects.toMatchObject({ code: 'conflict' });
      for (const invalid of [{ to: priya }, { amount: 10001 }, { from: leader, to: rahul }, { from: leader, to: priya }]) {
        await expect(store.write(guest, request({ ...payment, ...invalid }))).rejects.toMatchObject({ code: 'invalid' });
      }
      const received = request(payment);
      const paid = await store.write(guest, received);
      expect(await store.write(guest, received)).toEqual(paid);
      expect(paid.groups[0].entries[0]).toMatchObject({ kind: 'payment', settlementId: group.settlement?.id });
      await expect(store.write(owner, request(payment))).rejects.toMatchObject({ code: 'conflict' });
      const back = request({ type: 'setSettlementRoute', groupId, mode: 'direct', revision: paid.groups[0].revision });
      await expect(store.write(guest, back)).rejects.toMatchObject({ code: 'forbidden' });
      await store.write(owner, back);
      const after = await groupFor(guest);
      expect(after.settlement?.mode).toBe('direct');
      expect(after.entries).toEqual(paid.groups[0].entries);
      expect(positions(after).map(p => p.net)).toEqual([-10000, 0, 10000]);
    } finally { await db.exec('RESET ROLE'); }
    const messages = await db.query<{ topic: string }>('SELECT topic FROM realtime.messages');
    expect(messages.rows).toHaveLength(6);
    for (const actor of [owner, guest]) {
      expect(messages.rows.filter(m => m.topic === accountTopic(actor.id))).toHaveLength(3);
    }
  });

  it('shares the existing hotel bill and slot only with the invited account', async () => {
    expect(await store.read(owner)).toEqual({ profile: 'Satyam', groups: [], personal: [], personalEnabled: true, attachmentsEnabled: true });
    expect(await store.read(guest)).toEqual({ profile: 'Rahul', groups: [], personal: [], personalEnabled: true, attachmentsEnabled: true });
    const created = await startGoa();
    const { groups: [hotel] } = await store.write(owner, bill(created, 300_000, created.viewerId));
    const rahul = target(hotel, 1);
    expect(await store.read(outsider)).toEqual({ profile: 'Rahul', groups: [], personal: [], personalEnabled: true, attachmentsEnabled: true });
    await expect(store.write(outsider, bill(hotel, 300, hotel.viewerId))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.issue(outsider, rahul)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.revoke(outsider, rahul)).rejects.toMatchObject({ code: 'forbidden' });
    const { token, expiresAt } = await store.issue(owner, rahul);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
    expect((await groupFor(owner)).issuedInvites).toEqual([{ memberId: rahul.memberId, expiresAt }]);
    const { rows } = await db.query('SELECT token_hash FROM splitdvide_private.invites');
    expect(rows).toEqual([{ token_hash: createHash('sha256').update(token).digest('hex') }]);

    // Distinct accounts race to claim the same token; at most one binding can succeed.
    const [joined, denied] = await Promise.allSettled([store.claim(guest, token), store.claim(outsider, token)]);
    expect(joined.status).toBe('fulfilled');
    expect(denied).toMatchObject({ status: 'rejected', reason: { code: 'forbidden' } });
    const rahulGroup = await groupFor(guest);
    expect(rahulGroup.viewerId).toBe(rahul.memberId);
    expect(rahulGroup.members).toEqual(hotel.members);
    expect(rahulGroup.entries).toEqual(hotel.entries);
    expect(rahulGroup.inviteSlots).toBeNull();
    expect(rahulGroup.issuedInvites).toBeNull();
    expect(positions(rahulGroup).map(m => m.net)).toEqual([200_000, -100_000, -100_000]);
    expect((await groupFor(owner)).entries).toEqual(rahulGroup.entries);
    expect(await store.read(outsider)).toEqual({ profile: 'Rahul', groups: [], personal: [], personalEnabled: true, attachmentsEnabled: true });
    await expect(store.claim(guest, token)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.issue(owner, rahul)).rejects.toMatchObject({ code: 'forbidden' });
    const priya = target(hotel, 2);
    await expect(store.issue(guest, priya)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.revoke(guest, priya)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(guest, request({
      type: 'addMember', groupId: rahulGroup.id, revision: rahulGroup.revision, name: 'Another person',
    }))).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('commits concurrent retries once and replays the original response after a later revision', async () => {
    let group = await startGoa();
    group = (await store.write(owner, bill(group, 300_000, group.viewerId))).groups[0];
    group = (await store.claim(guest, (await store.issue(owner, target(group, 1))).token)).groups[0];
    const food = bill(group, 150_000, group.viewerId, 'Food');
    const { groups: [afterFood] } = await store.write(guest, food);
    // Idempotency keys are actor-scoped, including when the command payload differs.
    const transport = { ...bill(afterFood, 150_000, group.members[2].id, 'Transport'), operationId: food.operationId };
    group = (await store.write(owner, transport)).groups[0];
    expect(new Set(group.entries.map(entry => entry.id)).size).toBe(3);
    const payment: Command = {
      type: 'recordPayment', groupId: group.id, revision: group.revision,
      from: group.members[1].id, to: group.members[0].id, amount: 20_000,
    };
    const repay = request(payment);
    const [lost, retry] = await Promise.all([store.write(guest, repay), store.write(guest, repay)]);
    expect(retry).toEqual(lost);
    expect(retry.groups[0].revision).toBe(group.revision + 1);
    expect(retry.groups[0].entries.filter(e => e.kind === 'payment')).toHaveLength(1);
    expect(positions(retry.groups[0]).map(m => m.net)).toEqual([80_000, -30_000, -50_000]);
    expect(spending(retry.groups[0])).toBe(600_000);
    await expect(store.write(guest, { ...repay, command: { ...payment, amount: 20_001 } }))
      .rejects.toMatchObject({ code: 'invalid' });
    await expect(store.write(owner, repay)).rejects.toMatchObject({ code: 'conflict' });
    const later = await store.write(guest, request({ ...payment, revision: group.revision + 1, amount: 30_000 }));
    expect(later.groups[0].entries).toHaveLength(5);
    expect(await store.write(guest, repay)).toEqual(lost);
    expect((await groupFor(guest)).entries).toEqual(later.groups[0].entries);
  });

  it('revokes, rotates and expires invites and rejects second slots for the same account', async () => {
    const group = await startGoa();
    const rahul = target(group, 1);
    const priya = target(group, 2);
    const first = await store.issue(owner, rahul);
    const second = await store.issue(owner, rahul);
    await expect(store.claim(guest, first.token)).rejects.toMatchObject({ code: 'forbidden' });
    await store.revoke(owner, rahul);
    await store.revoke(owner, rahul);
    await expect(store.claim(guest, second.token)).rejects.toMatchObject({ code: 'forbidden' });
    const expired = await store.issue(owner, rahul);
    await db.query('UPDATE splitdvide_private.invites SET expires_at = clock_timestamp() - interval \'1 second\'');
    await expect(store.claim(guest, expired.token)).rejects.toMatchObject({ code: 'forbidden' });
    const current = await store.issue(owner, rahul);
    const otherSlot = await store.issue(owner, priya);
    await expect(store.claim(owner, current.token)).rejects.toMatchObject({ code: 'forbidden' });
    await store.claim(guest, current.token);
    await expect(store.claim(guest, otherSlot.token)).rejects.toMatchObject({ code: 'forbidden' });
    const { groups: [joined] } = await store.claim(outsider, otherSlot.token);
    expect(joined.viewerId).toBe(priya.memberId);
    expect(joined.members[2].name).toBe('Priya');
  });

  it('checks authorized revisions and rolls back invalid financial writes', async () => {
    const group = await startGoa();
    const expense = bill(group, 10_000, 'foreign-slot');
    await expect(store.write(owner, expense)).rejects.toMatchObject({ code: 'invalid' });
    await expect(store.write(owner, bill(group, 10_000, group.viewerId, 'Bill\0')))
      .rejects.toMatchObject({ code: 'invalid' });
    expect(await groupFor(owner)).toEqual(group);
    const { groups: [joined] } = await store.claim(guest, (await store.issue(owner, target(group, 1))).token);
    const valid = { ...bill(joined, 10_000, group.viewerId), operationId: expense.operationId };
    const concurrent = bill(joined, 9_000, joined.viewerId);
    const results = await Promise.allSettled([store.write(owner, valid), store.write(guest, concurrent)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'conflict' } });
    expect((await groupFor(owner)).entries).toHaveLength(1);
  });

  it('revises and voids only the creator’s expense with history, conflict checks and replay', async () => {
    // Run as the least-privilege runtime login: corrections need column-scoped UPDATE on entries.
    await db.exec('SET ROLE splitdvide_runtime');
    try {
    let group = await startGoa();
    group = (await store.write(owner, bill(group, 300_000, group.viewerId))).groups[0];
    group = (await store.claim(guest, (await store.issue(owner, target(group, 1))).token)).groups[0];
    const hotel = group.entries[0];
    if (hotel.kind !== 'expense') throw new Error('Expected the hotel bill.');
    const revise = (revision: number, version: number, amount: number): WriteRequest => request({
      type: 'reviseExpense', groupId: group.id, revision, id: hotel.id, version,
      date: hotel.date, description: 'Hotel', category: 'Stay', amount, payerId: hotel.payerId,
      method: 'equal', shares: hotel.shares.map(share => ({ memberId: share.memberId, amount: 0 })),
    });

    await expect(store.write(outsider, revise(group.revision, hotel.version, 320_000))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(guest, revise(group.revision, hotel.version, 320_000))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(owner, revise(group.revision, hotel.version + 1, 320_000))).rejects.toMatchObject({ code: 'conflict' });
    await expect(store.write(owner, revise(group.revision - 1, hotel.version, 320_000))).rejects.toMatchObject({ code: 'conflict' });

    const reviseRequest = revise(group.revision, hotel.version, 320_000);
    const revised = await store.write(owner, reviseRequest);
    const current = revised.groups[0].entries[0];
    expect(current.version).toBe(2);
    expect(current.kind === 'expense' && current.history?.map(r => [r.action, r.amount]))
      .toEqual([['created', 300_000], ['revised', 320_000]]);
    expect(spending(revised.groups[0])).toBe(320_000);
    expect(await store.write(owner, reviseRequest)).toEqual(revised);
    await expect(store.write(owner, revise(revised.groups[0].revision, 1, 330_000))).rejects.toMatchObject({ code: 'conflict' });

    const voided = await store.write(owner, request({
      type: 'voidExpense', groupId: group.id, revision: revised.groups[0].revision,
      id: hotel.id, version: 2, reason: 'Entered twice',
    }));
    const voidEntry = voided.groups[0].entries[0];
    expect(voidEntry.kind === 'expense' && voidEntry.voided?.reason).toBe('Entered twice');
    expect(voidEntry.kind === 'expense' && voidEntry.history?.map(r => r.action)).toEqual(['created', 'revised', 'voided']);
    expect(spending(voided.groups[0])).toBe(0);
    expect(positions(voided.groups[0]).reduce((sum, member) => sum + member.net, 0)).toBe(0);
    const sharedEntry = (await groupFor(guest)).entries[0];
    if (sharedEntry.kind !== 'expense') throw new Error('Expected the shared expense.');
    expect(sharedEntry.voided?.by).toBeTruthy();
    await expect(store.write(owner, request({
      type: 'voidExpense', groupId: group.id, revision: voided.groups[0].revision,
      id: hotel.id, version: 3, reason: 'Again',
    }))).rejects.toMatchObject({ code: 'invalid' });
    } finally {
      await db.exec('RESET ROLE');
    }
  });

  it('lets the designated payer edit, including receipts uploaded by the creator', async () => {
    const created = await startGoa();
    await store.claim(guest, (await store.issue(owner, target(created, 1))).token);
    let group = await groupFor(owner);
    const previous = bill(group, 12_000, group.members[1].id).command;
    if (previous.type !== 'addExpense') throw new Error('Expected an expense command.');
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    const attachment = await store.putAttachment(owner, group.id, { name: 'bill.png', mime: 'image/png', bytes: png });
    group = (await store.write(owner, request({ ...previous, attachments: [attachment] }))).groups[0];
    const expense = group.entries[0];
    const edit: Command = { ...previous, type: 'reviseExpense', id: expense.id, version: expense.version,
      revision: group.revision, description: 'Corrected hotel', attachments: [attachment] };

    await expect(store.write(owner, request(edit))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(guest, request({ type: 'voidExpense', groupId: group.id, revision: group.revision,
      id: expense.id, version: expense.version, reason: 'Wrong' }))).rejects.toMatchObject({ code: 'forbidden' });
    const revised = await store.write(guest, request(edit));
    expect(revised.groups[0].entries[0]).toMatchObject({ description: 'Corrected hotel', creatorId: created.viewerId,
      attachments: [attachment], history: [{ action: 'created' }, { action: 'revised', actorId: group.members[1].id }] });
  });

  it('records and reverses individual shares atomically with balances and party-only permissions', async () => {
    const created = await startGoa();
    const [ownerId, guestId, otherId] = created.members.map(m => m.id);
    await store.claim(guest, (await store.issue(owner, target(created, 1))).token);
    await store.claim(outsider, (await store.issue(owner, target(created, 2))).token);
    let group = await groupFor(owner);
    const add = bill(group, 12_000, guestId).command;
    if (add.type !== 'addExpense') throw new Error('Expected an expense command.');
    group = (await store.write(owner, request(add))).groups[0];
    const expense = group.entries[0];
    const status = (paid: boolean, from = ownerId, to = guestId): Command => ({ type: 'setExpenseSharePaid',
      groupId: group.id, revision: group.revision, id: expense.id, version: expense.version, from, to, paid });
    await expect(store.write(guest, request(status(true)))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(outsider, request(status(true)))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(owner, request(status(true, ownerId, otherId)))).rejects.toMatchObject({ code: 'invalid' });

    const pay = request(status(true));
    const paid = await store.write(owner, pay);
    expect(await store.write(owner, pay)).toEqual(paid);
    group = await groupFor(guest);
    const linked = group.entries[0];
    expect(linked).toMatchObject({ kind: 'payment', forExpenseId: expense.id, from: ownerId, to: guestId, amount: 4_000 });
    expect(positions(group).map(m => m.net)).toEqual([0, 4_000, -4_000]);
    expect(spending(group)).toBe(12_000);
    await expect(store.write(owner, request(status(true)))).rejects.toMatchObject({ code: 'invalid' });
    await expect(store.write(outsider, request(status(false)))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(owner, request({ type: 'voidPayment', groupId: group.id, revision: group.revision,
      id: linked.id, version: linked.version, reason: 'Wrong' }))).rejects.toMatchObject({ code: 'invalid' });
    await expect(store.write(owner, request({ type: 'voidExpense', groupId: group.id, revision: group.revision,
      id: expense.id, version: expense.version, reason: 'Wrong' }))).rejects.toMatchObject({ code: 'invalid' });

    group = (await store.write(outsider, request(status(true, otherId)))).groups[0];
    expect(positions(group).map(m => m.net)).toEqual([0, 0, 0]);
    const undo = request(status(false));
    const reopened = await store.write(guest, undo);
    expect(await store.write(guest, undo)).toEqual(reopened);
    expect(reopened.groups[0].entries.find(e => e.id === linked.id)).toMatchObject({ voided: { by: guestId } });
    expect(positions(await groupFor(owner)).map(m => m.net)).toEqual([-4_000, 4_000, 0]);
    await expect(store.write(owner, request(status(true)))).rejects.toMatchObject({ code: 'conflict' });
    group = await groupFor(owner);
    group = (await store.write(owner, request(status(true)))).groups[0];
    group = (await store.write(owner, request(status(false)))).groups[0];
    expect(positions(group).map(m => m.net)).toEqual([-4_000, 4_000, 0]);
  });

  it('carries original payments through signed edits and records all affected members’ notices', async () => {
    const created = await startGoa();
    const [ownerId, guestId, otherId] = created.members.map(m => m.id);
    await store.claim(guest, (await store.issue(owner, target(created, 1))).token);
    await store.claim(outsider, (await store.issue(owner, target(created, 2))).token);
    let group = await groupFor(owner);
    const add = bill(group, 12_000, guestId).command;
    if (add.type !== 'addExpense') throw new Error('Expected expense command.');
    group = (await store.write(owner, request(add))).groups[0];
    const expenseId = group.entries[0].id;
    const version = () => group.entries.find(entry => entry.id === expenseId)!.version;
    const pay = (from: string, to: string, paid = true, paymentId?: string): WriteRequest => request({
      type: 'setExpenseSharePaid', paid, paymentId, from, to, id: expenseId,
      version: version(), groupId: group.id, revision: group.revision,
    });
    const edit = (amount: number): WriteRequest => request({ ...add, type: 'reviseExpense', id: expenseId,
      version: version(), revision: group.revision, amount });

    group = (await store.write(owner, pay(ownerId, guestId))).groups[0];
    const original = group.entries[0];
    group = (await store.write(guest, edit(15_000))).groups[0];
    const revised = group.entries.find(entry => entry.id === expenseId);
    expect(revised?.kind === 'expense' && revised.history?.at(-1)?.paymentAdjustments).toEqual([
      { memberId: ownerId, before: 0, after: -1_000 },
      { memberId: guestId, before: 4_000, after: 6_000 },
      { memberId: otherId, before: -4_000, after: -5_000 },
    ]);
    group = (await store.write(owner, pay(ownerId, guestId))).groups[0];
    const topUp = group.entries[0];
    expect(topUp).toMatchObject({ kind: 'payment', amount: 1_000, forExpenseId: expenseId });
    expect(group.entries.find(entry => entry.id === original.id)).toEqual(original);

    group = (await store.write(guest, edit(9_000))).groups[0];
    expect(positions(group).map(member => member.net)).toEqual([2_000, 1_000, -3_000]);
    const latest = (await groupFor(outsider)).entries.find(entry => entry.id === expenseId);
    expect(latest?.kind === 'expense' && latest.history?.at(-1)?.paymentAdjustments).toEqual([
      { memberId: ownerId, before: 0, after: 2_000 },
      { memberId: guestId, before: 5_000, after: 1_000 },
      { memberId: otherId, before: -5_000, after: -3_000 },
    ]);
    await expect(store.write(outsider, pay(otherId, ownerId))).rejects.toMatchObject({ code: 'invalid' });
    group = (await store.write(guest, pay(guestId, ownerId))).groups[0];
    expect(group.entries[0]).toMatchObject({ kind: 'payment', amount: 2_000, from: guestId, to: ownerId });
    expect(positions(group).map(member => member.net)).toEqual([0, 3_000, -3_000]);

    await expect(store.write(guest, pay(ownerId, guestId, false))).rejects.toMatchObject({ code: 'invalid' });
    await expect(store.write(outsider, pay(ownerId, guestId, false, topUp.id))).rejects.toMatchObject({ code: 'forbidden' });
    group = (await store.write(guest, pay(ownerId, guestId, false, topUp.id))).groups[0];
    expect(group.entries.find(entry => entry.id === topUp.id)?.voided?.by).toBe(guestId);
    expect(group.entries.find(entry => entry.id === original.id)).toEqual(original);
    expect(positions(group).map(member => member.net)).toEqual([-1_000, 4_000, -3_000]);
  });

  it('validates an earlier payment against the cutoff and syncs one receipt to both parties', async () => {
    const created = await startGoa();
    const [me, rahul] = created.members.map(m => m.id);
    const invite = await store.issue(owner, target(created, 1));
    await store.claim(guest, invite.token);
    const add = async (actor: Account, payerId: string, amount: number, date: string) => {
      const group = await groupFor(actor);
      return store.write(actor, request({ type: 'addExpense', groupId: group.id, revision: group.revision,
        description: 'Lunch', category: 'Food', amount, date, payerId, method: 'equal',
        shares: [me, rahul].map(memberId => ({ memberId, amount: 0 })) }));
    };
    await add(guest, rahul, 4000, '2025-01-01');
    const { groups: [group] } = await add(owner, me, 24000, '2025-01-03');
    const payment: Command = { type: 'recordEarlierPayment', groupId: group.id, revision: group.revision,
      from: me, to: rahul, amount: 2000, date: '2025-01-02', beforeExpenseId: group.entries[0].id };
    await expect(store.write(owner, request({ ...payment, amount: 2001 }))).rejects.toMatchObject({ code: 'invalid' });
    const receipt = request(payment);
    await store.write(owner, receipt);
    await store.write(owner, receipt);
    await expect(store.write(guest, request(payment))).rejects.toMatchObject({ code: 'conflict' });
    const synced = await groupFor(guest);
    expect(synced.entries).toHaveLength(3);
    expect(synced.entries[0]).toMatchObject({ kind: 'payment', date: payment.date, beforeExpenseId: payment.beforeExpenseId });
    expect(positions(synced).map(m => m.net)).toEqual([12000, -12000, 0]);
    await expect(store.write(guest, request({ ...payment, revision: synced.revision }))).rejects.toMatchObject({ code: 'invalid' });
  });

  it('voids a payment only for its recorder with conflict checks and replay', async () => {
    let group = await startGoa();
    group = (await store.write(owner, bill(group, 300_000, group.viewerId))).groups[0];
    group = (await store.claim(guest, (await store.issue(owner, target(group, 1))).token)).groups[0];
    const recorded = await store.write(guest, request({ type: 'recordPayment', groupId: group.id,
      revision: group.revision, from: group.members[1].id, to: group.members[0].id, amount: 20_000 }));
    const entry = recorded.groups[0].entries[0];
    if (entry.kind !== 'payment') throw new Error('Expected the payment.');
    expect(positions(recorded.groups[0]).map(m => m.net)).toEqual([180_000, -80_000, -100_000]);

    const voidPayment = (revision: number, version: number, reason = 'Recorded twice'): WriteRequest => request({
      type: 'voidPayment', groupId: group.id, revision, id: entry.id, version, reason,
    });
    await expect(store.write(owner, voidPayment(recorded.groups[0].revision, 1))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(guest, voidPayment(recorded.groups[0].revision, 2))).rejects.toMatchObject({ code: 'conflict' });

    const voidRequest = voidPayment(recorded.groups[0].revision, 1);
    const voided = await store.write(guest, voidRequest);
    const voidEntry = voided.groups[0].entries[0];
    expect(voidEntry.kind === 'payment' && voidEntry.voided?.reason).toBe('Recorded twice');
    expect(voidEntry.version).toBe(2);
    expect(positions(voided.groups[0]).map(m => m.net)).toEqual([200_000, -100_000, -100_000]);
    expect(spending(voided.groups[0])).toBe(300_000);
    expect(await store.write(guest, voidRequest)).toEqual(voided);
    await expect(store.write(guest, voidPayment(voided.groups[0].revision, 2, 'Again'))).rejects.toMatchObject({ code: 'invalid' });
    expect((await store.read(owner)).groups[0].entries[0].version).toBe(2);
    expect((await store.read(outsider)).groups).toEqual([]);
  });

  it('stores private receipt bytes and only lets the actor reference their own group uploads', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const pdf = new Uint8Array(Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n'));
    const group = await startGoa();
    await expect(store.putAttachment(owner, group.id, { name: 'bad.png', mime: 'image/png', bytes: new Uint8Array([1, 2, 3]) }))
      .rejects.toMatchObject({ code: 'invalid' });
    await expect(store.putAttachment(owner, group.id, { name: 'empty.pdf', mime: 'application/pdf', bytes: new Uint8Array() }))
      .rejects.toMatchObject({ code: 'invalid' });
    await expect(store.putAttachment(outsider, group.id, { name: 'bill.png', mime: 'image/png', bytes: png }))
      .rejects.toMatchObject({ code: 'forbidden' });

    const uploaded = await store.putAttachment(owner, group.id, { name: 'hotel.png', mime: 'image/png', bytes: png });
    expect(uploaded).toMatchObject({ name: 'hotel.png', type: 'image/png', size: png.byteLength });
    const bill = await store.putAttachment(owner, group.id, { name: 'bill.pdf', mime: 'application/pdf', bytes: pdf });
    // An orphan upload is visible to its uploader, not to another member or an outsider.
    expect((await store.getAttachment(owner, uploaded.id)).bytes).toEqual(png);
    await expect(store.getAttachment(outsider, uploaded.id)).rejects.toMatchObject({ code: 'forbidden' });

    // The client supplies forged metadata; the stored row is authoritative.
    const add: WriteRequest = request({ type: 'addExpense', groupId: group.id, revision: group.revision,
      date: '2026-07-15', description: 'Hotel', category: 'Stay', amount: 300_000, payerId: group.viewerId,
      method: 'equal', shares: group.members.map(member => ({ memberId: member.id, amount: 0 })),
      attachments: [{ id: uploaded.id, name: 'forged.exe', type: 'application/pdf', size: 1 }] });
    const added = await store.write(owner, add);
    const entry = added.groups[0].entries[0];
    if (entry.kind !== 'expense') throw new Error('Expected the expense.');
    expect(entry.attachments).toEqual([uploaded]);
    expect(await store.write(owner, add)).toEqual(added);

    // Claiming the slot lets the member read the receipt and attach their own next bill.
    const joined = await store.claim(guest, (await store.issue(owner, target(group, 1))).token);
    expect((await store.getAttachment(guest, uploaded.id)).bytes).toEqual(png);
    await expect(store.putAttachment(guest, group.id, { name: 'lunch.png', mime: 'image/png', bytes: png }))
      .resolves.toMatchObject({ name: 'lunch.png' });
    // A member cannot reuse another account's upload or attach to a different group.
    await expect(store.write(guest, request({ type: 'addExpense', groupId: group.id, revision: joined.groups[0].revision,
      date: '2026-07-16', description: 'Lunch', category: 'Food', amount: 10_000, payerId: group.members[1].id,
      method: 'equal', shares: group.members.map(member => ({ memberId: member.id, amount: 0 })),
      attachments: [{ id: bill.id, name: 'bill.pdf', type: 'application/pdf', size: pdf.byteLength }] })))
      .rejects.toMatchObject({ code: 'invalid' });

    // Removing a receipt on revision detaches it from the expense; a detached upload is private again.
    const revised = await store.write(owner, request({ type: 'reviseExpense', groupId: group.id,
      revision: joined.groups[0].revision, id: entry.id, version: 1, date: '2026-07-15', description: 'Hotel',
      category: 'Stay', amount: 300_000, payerId: group.viewerId, method: 'equal',
      shares: group.members.map(member => ({ memberId: member.id, amount: 0 })), attachments: [] }));
    const updated = revised.groups[0].entries.find(candidate => candidate.id === entry.id);
    expect(updated?.kind === 'expense' && updated.attachments).toBeNull();
    const { rows } = await db.query<{ entry_id: string | null }>('SELECT entry_id FROM splitdvide_private.attachments WHERE id = $1', [uploaded.id]);
    expect(rows).toEqual([{ entry_id: null }]);
    await expect(store.getAttachment(guest, uploaded.id)).rejects.toMatchObject({ code: 'forbidden' });
    expect((await store.getAttachment(owner, uploaded.id)).bytes).toEqual(png);
  });

  it('stores a one-off person on an expense and lets its recorder track payment', async () => {
    let group = await startGoa();
    const add = request({ type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-15',
      description: 'Dinner', category: 'Food', amount: 10_000, payerId: group.viewerId, method: 'equal',
      shares: group.members.map(member => ({ memberId: member.id, amount: 0 })),
      guests: [{ id: 'guest-dev', name: 'Dev', amount: 0, paidAt: null }] });
    const added = await store.write(owner, add);
    const entry = added.groups[0].entries[0];
    if (entry.kind !== 'expense') throw new Error('Expected the expense.');
    expect(entry.guests).toEqual([{ id: 'guest-dev', name: 'Dev', amount: 2_500, paidAt: null }]);
    expect(positions(added.groups[0]).map(m => m.net)).toEqual([5_000, -2_500, -2_500]);
    expect(await store.write(owner, add)).toEqual(added);

    // A claimed member who neither added nor paid cannot tick the one-off payment.
    group = (await store.claim(guest, (await store.issue(owner, target(group, 1))).token)).groups[0];
    const tick = request({ type: 'setGuestPaid', groupId: group.id, revision: group.revision,
      id: entry.id, version: 1, guestId: 'guest-dev', paid: true });
    await expect(store.write(guest, tick)).rejects.toMatchObject({ code: 'forbidden' });
    const paid = await store.write(owner, tick);
    expect(paid.groups[0].entries[0].kind === 'expense' && paid.groups[0].entries[0].guests?.[0].paidAt).toBeTruthy();
    expect(await store.write(owner, tick)).toEqual(paid);
    await expect(store.write(owner, request({ type: 'setGuestPaid', groupId: group.id,
      revision: paid.groups[0].revision, id: entry.id, version: 1, guestId: 'guest-dev', paid: false })))
      .rejects.toMatchObject({ code: 'conflict' });
  });

  it('tracks private spending without a person, debt or group notifications', async () => {
    const group = await startGoa();
    await store.claim(guest, (await store.issue(owner, target(group, 1))).token);
    const before = await store.read(owner);
    const expense = { type: 'addPersonal', direction: 'spent', amount: 12551, category: 'Travel',
      reason: 'Station taxi', date: '2026-04-18' } as const;
    const write = request(expense);
    await db.exec('TRUNCATE realtime.messages; SET ROLE splitdvide_runtime');
    try {
      const added = await store.write(owner, write);
      expect(added.personal[0]).toMatchObject({ amount: 12551, direction: 'spent', person: null, dueDate: null, settledAt: null });
      expect(added.groups).toEqual(before.groups);
      expect(await store.write(owner, write)).toEqual(added);
      expect((await store.read(guest)).personal).toEqual([]);
      const { id, version } = added.personal[0];
      await expect(store.write(guest, request({ type: 'deletePersonal', id, version }))).rejects.toMatchObject({ code: 'invalid' });
      await expect(store.write(owner, request({ type: 'settlePersonal', id, version, settled: true })))
        .rejects.toMatchObject({ code: 'invalid' });
      for (const invalid of [{ direction: 'owed' as const }, { person: 'Aman' }, { dueDate: '2026-04-19' }, { amount: 0 }]) {
        await expect(store.write(owner, request({ ...expense, ...invalid }))).rejects.toMatchObject({ code: 'invalid' });
      }
      const revised = await store.write(owner, request({ ...expense, type: 'revisePersonal', id, version, amount: 14000 }));
      expect(revised.personal[0]).toMatchObject({ amount: 14000, version: 2 });
      await expect(store.write(owner, request({ type: 'deletePersonal', id, version }))).rejects.toMatchObject({ code: 'conflict' });
      const deleted = await store.write(owner, request({ type: 'deletePersonal', id, version: 2 }));
      expect(deleted.personal).toEqual([]);
      expect(deleted.groups).toEqual(before.groups);
    } finally { await db.exec('RESET ROLE'); }
    const { rows } = await db.query<{ topic: string }>('SELECT topic FROM realtime.messages');
    expect(rows.map(row => row.topic)).toEqual(Array(3).fill(accountTopic(owner.id)));
  });

  it('keeps personal records private to the owning account with version checks, hints and replay', async () => {
    await db.exec('SET ROLE splitdvide_runtime');
    try {
      const add = request({ type: 'addPersonal', direction: 'lent', person: 'Aman', amount: 50_000,
        reason: 'Netflix', category: 'Subscription', tag: 'Netflix', date: '2026-07-01', dueDate: '2026-07-15' });
      const added = await store.write(owner, add);
      expect(added.personal).toHaveLength(1);
      expect(added.groups).toEqual([]);
      expect(await store.write(owner, add)).toEqual(added);
      expect((await store.read(guest)).personal).toEqual([]);
      const entry = added.personal[0];
      expect(entry).toMatchObject({ direction: 'lent', person: 'Aman', amount: 50_000, version: 1, settledAt: null });

      await expect(store.write(owner, request({ type: 'settlePersonal', id: entry.id, version: 2, settled: true })))
        .rejects.toMatchObject({ code: 'conflict' });
      const settled = await store.write(owner, request({ type: 'settlePersonal', id: entry.id, version: 1, settled: true }));
      expect(settled.personal[0].settledAt).toBeTruthy();
      const revised = await store.write(owner, request({ type: 'revisePersonal', id: entry.id, version: 2,
        direction: 'lent', person: 'Aman', amount: 60_000, reason: 'Netflix + Prime', category: 'Subscription',
        tag: null, date: '2026-07-02', dueDate: null }));
      expect(revised.personal[0]).toMatchObject({ amount: 60_000, version: 3 });
      expect((await store.read(owner)).personal[0].amount).toBe(60_000);
      const deleted = await store.write(owner, request({ type: 'deletePersonal', id: entry.id, version: 3 }));
      expect(deleted.personal).toEqual([]);
      await expect(store.write(owner, request({ type: 'deletePersonal', id: entry.id, version: 3 })))
        .rejects.toMatchObject({ code: 'invalid' });
    } finally {
      await db.exec('RESET ROLE');
    }
    // Hints are transactional and addressed only to the owning account.
    const { rows } = await db.query<{ topic: string }>('SELECT topic FROM realtime.messages');
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map(row => row.topic))).toEqual(new Set([accountTopic(owner.id)]));
  });

  it('keeps profile edits attached to claimed slots and never loads preview samples', async () => {
    const group = await startGoa();
    await store.claim(guest, (await store.issue(owner, target(group, 1))).token);
    const renamed = await store.write(guest, request({ type: 'rename', name: 'Rahul J' }));
    expect(renamed.profile).toBe('Rahul J');
    expect(renamed.groups[0].viewerId).toBe(group.members[1].id);
    expect((await groupFor(owner)).members[1]).toEqual({ id: group.members[1].id, name: 'Rahul J' });
    expect(await store.write(guest, request({ type: 'removeSamples' }))).toEqual(renamed);
  });

  it('writes transactional, empty private hints for affected accounts, not outsiders or unclaimed slots', async () => {
    const created = await startGoa();
    const slot = target(created, 1);
    await store.revoke(owner, slot); // no change
    const { token } = await store.issue(owner, slot);
    await store.revoke(owner, slot);
    await expect(store.claim(guest, token)).rejects.toMatchObject({ code: 'forbidden' });
    const next = await store.issue(owner, slot);
    await store.claim(guest, next.token);
    const before = await groupFor(owner);
    await expect(store.write(outsider, bill(before, 3000, before.viewerId))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(owner, bill(before, 3000, 'not-a-payer'))).rejects.toMatchObject({ code: 'invalid' });
    const expense = bill(before, 3000, before.viewerId);
    await store.write(owner, expense);
    await store.write(owner, expense); // idempotent replay emits nothing
    const { rows } = await db.query<{ topic: string }>('SELECT topic, event, payload, extension, private FROM realtime.messages');
    const hint = (account: Account) => ({ topic: accountTopic(account.id), event: 'ledger_changed', payload: {}, extension: 'broadcast', private: true });
    expect(rows).toHaveLength(8);
    expect(rows.filter(row => row.topic === accountTopic(owner.id))).toEqual(Array.from({ length: 6 }, () => hint(owner)));
    expect(rows.filter(row => row.topic === accountTopic(guest.id))).toEqual(Array.from({ length: 2 }, () => hint(guest)));
    // Rollback must also remove hints already enqueued by the trigger.
    await expect(db.transaction(async tx => {
      await tx.query('UPDATE splitdvide_private.groups SET revision = revision + 1 WHERE id = $1', [before.id]);
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    expect((await db.query('SELECT * FROM realtime.messages')).rows).toHaveLength(rows.length);
  });

  it('authorizes two sessions for an account, isolates outsiders and blocks client publishing', async () => {
    const created = await startGoa();
    const [first, second, stranger, device1, device2, guestSession, outsiderSession] = Array.from({ length: 7 }, () => randomUUID());
    await db.query(`INSERT INTO auth.sessions (id, user_id) VALUES ($1, $2), ($3, $2), ($4, $5), ($6, $7)`,
      [device1, first, device2, outsiderSession, stranger, guestSession, second]);
    await db.query(`SELECT realtime.send('{}'::jsonb, 'ledger_changed', $1, true), realtime.send('{}'::jsonb, 'ledger_changed', $2, true)`, [accountTopic(first), accountTopic(second)]);
    const scope = async (role: 'anon' | 'authenticated', user: string, session: string, topic: string, check: () => Promise<void>) => {
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false), set_config('realtime.topic', $3, false)`,
        [user, JSON.stringify({ session_id: session }), topic]);
      await db.exec(`SET ROLE ${role}`);
      try { await check(); } finally { await db.exec('RESET ROLE'); }
    };
    const inbox = () => db.query('SELECT topic FROM realtime.messages').then(r => r.rows);
    for (const device of [device1, device2]) await scope('authenticated', first, device, accountTopic(first), async () => {
      expect(await inbox()).toEqual([{ topic: accountTopic(first) }]);
      await expect(db.query('INSERT INTO realtime.messages (topic, extension) VALUES ($1, $2)', [accountTopic(first), 'broadcast'])).rejects.toMatchObject({ code: '42501' });
      await expect(db.query('SELECT * FROM splitdvide_private.groups WHERE id = $1', [created.id])).rejects.toMatchObject({ code: '42501' });
      await expect(db.query('SELECT splitdvide_private.active_session($1, $2)', [first, device])).rejects.toMatchObject({ code: '42501' });
    });
    await scope('authenticated', second, guestSession, accountTopic(second), async () => {
      expect(await inbox()).toEqual([{ topic: accountTopic(second) }]);
    });
    await scope('authenticated', stranger, outsiderSession, accountTopic(first), async () => { expect(await inbox()).toEqual([]); });
    await scope('authenticated', stranger, outsiderSession, 'unrelated', async () => { expect(await inbox()).toEqual([]); });
    await scope('anon', '', '', accountTopic(first), async () => { expect(await inbox()).toEqual([]); });
    await db.query(`UPDATE auth.sessions SET not_after = statement_timestamp() - INTERVAL '1 second' WHERE id = $1`, [device1]);
    await db.query('DELETE FROM auth.sessions WHERE id = $1', [device2]);
    await scope('authenticated', first, device1, accountTopic(first), async () => { expect(await inbox()).toEqual([]); });
    await scope('authenticated', first, device2, accountTopic(first), async () => { expect(await inbox()).toEqual([]); });
    await db.exec('SET ROLE splitdvide_runtime');
    try {
      expect((await db.query('SELECT splitdvide_private.active_session($1, $2) AS active', [stranger, outsiderSession])).rows).toEqual([{ active: true }]);
      expect((await db.query('SELECT splitdvide_private.active_session($1, $2) AS active', [first, device2])).rows).toEqual([{ active: false }]);
      await expect(db.query('SELECT * FROM auth.sessions')).rejects.toMatchObject({ code: '42501' });
      await store.write(owner, bill(created, 1500, created.viewerId)); // Runtime can notify only via the trigger.
    } finally { await db.exec('RESET ROLE'); }
  });

  it('does not grant the PostgreSQL public role access to private ledger tables', async () => {
    await startGoa();
    await db.exec('CREATE ROLE untrusted_test_role NOLOGIN; SET ROLE untrusted_test_role');
    try {
      await expect(db.query('SELECT * FROM splitdvide_private.groups')).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.exec('RESET ROLE');
    }
  });
});
