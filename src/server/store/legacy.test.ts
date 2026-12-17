import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Command, Group, WriteRequest } from '../../contracts/ledger';
import type { SharedStore } from '../../contracts/shared';
import { createSharedStore, type Connection } from './store';

const owner = { id: 'legacy-owner', displayName: 'Satyam' };
const guest = { id: 'legacy-guest', displayName: 'Rahul' };
const request = (command: Command): WriteRequest => ({ operationId: randomUUID(), command });

let db: PGlite;
let store: SharedStore;

beforeAll(async () => {
  db = await PGlite.create();
  await db.exec(await readFile(new URL('../../../db/test_supabase_fixture.sql', import.meta.url), 'utf8'));
  const directory = new URL('../../../supabase/migrations/', import.meta.url);
  // Simulate a hosted database that has only the four original migrations.
  for (const migration of (await readdir(directory))
    .filter(name => name.endsWith('.sql') && !name.includes('personal_entries') && !name.includes('attachments')).sort()) {
    await db.exec(await readFile(new URL(migration, directory), 'utf8'));
  }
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

function bill(group: Group, description = 'Hotel'): Command {
  return {
    type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-15',
    description, category: 'Stay', amount: 300_000, payerId: group.viewerId, method: 'equal',
    shares: group.members.map(member => ({ memberId: member.id, amount: 0 })),
  };
}

describe('store without the personal migration', () => {
  it('keeps group reads and writes working and rejects personal writes', async () => {
    const create = request({ type: 'createGroup', name: 'Goa', theme: 'trip', names: ['Rahul'] });
    const { groups: [group] } = await store.write(owner, create);
    const withBill = await store.write(owner, request(bill(group)));
    expect(withBill.groups[0].entries).toHaveLength(1);
    expect(withBill.personalEnabled).toBe(false);
    expect(withBill.attachmentsEnabled).toBe(false);
    expect(withBill.personal).toEqual([]);
    expect((await store.read(owner)).groups).toHaveLength(1);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await expect(store.putAttachment(owner, group.id, { name: 'bill.png', mime: 'image/png', bytes: png }))
      .rejects.toMatchObject({ code: 'disabled' });
    await expect(store.getAttachment(owner, 'file-1')).rejects.toMatchObject({ code: 'disabled' });
    const receiptBill = bill(withBill.groups[0], 'With receipt');
    if (receiptBill.type !== 'addExpense') throw new Error('Expected an expense command.');
    await expect(store.write(owner, request({
      ...receiptBill, attachments: [{ id: 'file-1', name: 'bill.png', type: 'image/png', size: 8 }],
    }))).rejects.toMatchObject({ code: 'disabled' });

    const personal = request({ type: 'addPersonal', direction: 'lent', person: 'Aman', amount: 50_000,
      reason: 'Netflix', category: 'Subscription', tag: null, date: '2026-07-01', dueDate: null });
    await expect(store.write(owner, personal)).rejects.toMatchObject({ code: 'disabled' });
    expect((await store.read(owner)).personal).toEqual([]);

    // A rejected personal write must not affect later group writes.
    const second = await store.write(owner, request(bill(withBill.groups[0], 'Lunch')));
    expect(second.groups[0].entries).toHaveLength(2);
    const latest = second.groups[0].entries[0];
    expect(latest.kind === 'expense' && latest.description).toBe('Lunch');
    await store.write(owner, request({
      type: 'setSettlementRoute', mode: 'leader', groupId: group.id, revision: second.groups[0].revision,
    }));
    const routed = (await store.read(owner)).groups[0];
    expect(routed.settlement).toMatchObject({ mode: 'leader', creatorId: routed.viewerId });
    expect(routed.entries).toEqual(second.groups[0].entries);
    expect((await store.read(guest)).groups).toEqual([]);

    // An already-running server picks up the new migrations on the next read.
    await db.exec(await readFile(new URL('../../../supabase/migrations/20261216131900_personal_entries.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../../../supabase/migrations/20261216132000_expense_attachments.sql', import.meta.url), 'utf8'));
    expect((await store.read(owner)).personalEnabled).toBe(true);
    expect((await store.read(owner)).attachmentsEnabled).toBe(true);
    const added = await store.write(owner, personal);
    expect(added.personal).toHaveLength(1);
    expect(added.groups).toEqual([routed]);
    const uploaded = await store.putAttachment(owner, group.id, { name: 'bill.png', mime: 'image/png', bytes: png });
    expect(uploaded).toMatchObject({ name: 'bill.png', type: 'image/png', size: 8 });
    expect((await store.getAttachment(owner, uploaded.id)).bytes).toEqual(png);
  });
});
