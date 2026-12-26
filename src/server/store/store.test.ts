import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Command, Group, WriteRequest } from '../../contracts/ledger';
import type { Account, SharedStore } from '../../contracts/shared';
import { expenseUpdates } from '../../domain/expense-edits';
import { positions, spending } from '../../domain/money';
import { createSharedStore, groupSignal, type Connection } from './store';

const owner = { id: 'satyam-account', displayName: 'Satyam' };
const guest = { id: 'rahul-account', displayName: 'Rahul' };
// A matching name is not proof of membership.
const outsider = { id: 'outsider-account', displayName: 'Rahul' };
const request = (command: Command): WriteRequest => ({ operationId: randomUUID(), command });

let db: PGlite;
let store: SharedStore;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(await readFile(new URL('../../../db/001_shared_ledger.sql', import.meta.url), 'utf8'));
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
  await db.exec('TRUNCATE splitdvide_private.groups CASCADE');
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
  it('shares the existing hotel bill and slot only with the invited account', async () => {
    expect(await store.read(owner)).toEqual({ profile: 'Satyam', groups: [] });
    expect(await store.read(guest)).toEqual({ profile: 'Rahul', groups: [] });
    const created = await startGoa();
    const { groups: [hotel] } = await store.write(owner, bill(created, 300_000, created.viewerId));
    const rahul = target(hotel, 1);
    expect(await store.read(outsider)).toEqual({ profile: 'Rahul', groups: [] });
    await expect(store.write(outsider, bill(hotel, 300, hotel.viewerId))).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.issue(outsider, rahul)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.revoke(outsider, rahul)).rejects.toMatchObject({ code: 'forbidden' });
    const { token, expiresAt } = await store.issue(owner, rahul);
    expect(Date.parse(expiresAt)).toBeGreaterThan(Date.now());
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
    expect(positions(rahulGroup).map(m => m.net)).toEqual([200_000, -100_000, -100_000]);
    expect((await groupFor(owner)).entries).toEqual(rahulGroup.entries);
    expect(await store.read(outsider)).toEqual({ profile: 'Rahul', groups: [] });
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

  it('shares a single on-behalf payment with the sender, recipient and covered member', async () => {
    const created = await startGoa();
    const priya = { id: 'priya-account', displayName: 'Priya' };
    await store.claim(guest, (await store.issue(owner, target(created, 1))).token);
    await store.claim(priya, (await store.issue(owner, target(created, 2))).token);
    const group = await groupFor(guest);
    const [sender, rahul, covered] = group.members;
    const { groups: [lunch] } = await store.write(guest, request({
      type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-15',
      description: 'Lunch', category: 'Food', amount: 40_000, payerId: rahul.id, method: 'equal',
      shares: [...group.members.map(m => ({ memberId: m.id, amount: 0 })),
        { memberId: 'guest-01', guestName: '', amount: 0 }],
    }));
    const anonymous = positions(lunch)[3];
    const transfer = request({
      type: 'recordPayment', groupId: group.id, revision: lunch.revision,
      from: sender.id, to: rahul.id, amount: 15_000,
      allocations: [{ memberId: covered.id, amount: 10_000 }, { memberId: anonymous.id, amount: 5000 }],
    });
    await expect(store.write(outsider, transfer)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(store.write(priya, transfer)).rejects.toMatchObject({ code: 'invalid' });
    const result = await store.write(owner, transfer);
    expect(await store.write(owner, transfer)).toEqual(result);
    await expect(store.write(guest, transfer)).rejects.toMatchObject({ code: 'conflict' });
    for (const viewer of [owner, guest, priya]) {
      const snapshot = await groupFor(viewer);
      expect(snapshot.members).toHaveLength(3);
      expect(snapshot.entries).toHaveLength(2);
      expect(snapshot.entries[0]).toMatchObject({ kind: 'payment', creatorId: sender.id, amount: 15_000 });
      expect(positions(snapshot).map(m => m.net)).toEqual([-10_000, 15_000, 0, -5000]);
    }
    await expect(store.issue(owner, { groupId: group.id, memberId: anonymous.id })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('edits one settled split in place and notifies the sender and receiver once, even with an unchanged total', async () => {
    const priya = { id: 'priya-account', displayName: 'Priya' };
    let group = await startGoa();
    const [me, receiver, sender] = group.members;
    await store.claim(guest, (await store.issue(owner, target(group, 1))).token);
    group = (await store.claim(priya, (await store.issue(owner, target(group, 2))).token)).groups[0];
    group = (await store.write(owner, bill(group, 30_000, receiver.id))).groups[0];
    const original = group.entries[0];
    if (original.kind !== 'expense') throw new Error('Expected hotel bill');
    group = (await store.write(priya, request({
      type: 'recordPayment', groupId: group.id, revision: group.revision,
      from: sender.id, to: receiver.id, amount: 10_000,
    }))).groups[0];

    const correction = {
      type: 'editExpense' as const, expenseId: original.id, version: original.version,
      groupId: group.id, revision: group.revision, date: original.date,
      category: original.category, description: original.description, payerId: receiver.id,
      amount: 30_000, method: 'exact' as const, shares: [
        { memberId: me.id, amount: 10_000 }, { memberId: receiver.id, amount: 6_000 }, { memberId: sender.id, amount: 14_000 },
      ],
    };
    const events: string[] = [];
    const stop = await db.listen('splitdvide_changes', value => events.push(value));
    try {
      await expect(store.write(guest, request(correction))).rejects.toMatchObject({ code: 'forbidden' });
      await expect(store.write(outsider, request(correction))).rejects.toMatchObject({ code: 'forbidden' });
      await expect(store.write(owner, request({ ...correction, version: 9 }))).rejects.toMatchObject({ code: 'conflict' });
      await expect(store.write(owner, request({ ...correction, amount: 29_999 }))).rejects.toMatchObject({ code: 'invalid' });
      const edit = request(correction);
      const saved = await store.write(owner, edit);
      expect(await store.write(owner, edit)).toEqual(saved);
      await expect(store.write(owner, request(correction))).rejects.toMatchObject({ code: 'conflict' });
      expect(events).toEqual([groupSignal(group.id)]);
      const updated = saved.groups[0];
      expect(updated.revision).toBe(group.revision + 1);
      expect(updated.entries).toHaveLength(2);
      expect(updated.entries[0]).toEqual(group.entries[0]);
      expect(updated.entries[1]).toMatchObject({ id: original.id, createdAt: original.createdAt, creatorId: me.id,
        version: 2, shares: correction.shares });
      expect(spending(updated)).toBe(30_000);
      expect(positions(updated).map(m => m.net)).toEqual([-10_000, 14_000, -4_000]);
      const received = expenseUpdates((await store.read(guest)).groups);
      const sent = expenseUpdates((await store.read(priya)).groups);
      expect(received).toHaveLength(1);
      expect(sent).toHaveLength(1);
      expect(received[0].impact).toEqual({ memberId: receiver.id, before: 10_000, after: 14_000 });
      expect(sent[0].impact).toEqual({ memberId: sender.id, before: 0, after: -4_000 });
      expect(expenseUpdates((await store.read(outsider)).groups)).toHaveLength(0);
    } finally {
      await stop();
    }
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

  it('keeps profile edits attached to claimed slots and never loads preview samples', async () => {
    const group = await startGoa();
    await store.claim(guest, (await store.issue(owner, target(group, 1))).token);
    const renamed = await store.write(guest, request({ type: 'rename', name: 'Rahul J' }));
    expect(renamed.profile).toBe('Rahul J');
    expect(renamed.groups[0].viewerId).toBe(group.members[1].id);
    expect((await groupFor(owner)).members[1]).toEqual({ id: group.members[1].id, name: 'Rahul J' });
    expect(await store.write(guest, request({ type: 'removeSamples' }))).toEqual(renamed);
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
