import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Account } from '../../contracts/shared';
import { createSharedStore, type Connection, type Database } from './store';
import { createSocialStore } from './social';
import { privateVisibility } from '../../contracts/social';

const owner: Account = { id: 'delete-owner', displayName: 'Owner' };
const guest: Account = { id: 'delete-guest', displayName: 'Guest' };
let db: PGlite;
let ledger: ReturnType<typeof createSharedStore>;
let social: ReturnType<typeof createSocialStore>;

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
  const database: Database = { ...connection(db),
    transaction: <T>(fn: (tx: Connection) => Promise<T>) => db.transaction(tx => fn(connection(tx))) };
  ledger = createSharedStore(database);
  social = createSocialStore(database);
}, 30_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('RESET ROLE; TRUNCATE splitdvide_private.accounts, splitdvide_private.groups, splitdvide_private.rate_limits CASCADE; SET ROLE splitdvide_runtime');
});

describe('account deletion', () => {
  it('removes a solo account with its private records and blockers shared groups', async () => {
    const { groups: [group] } = await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'createGroup', name: 'Solo', theme: 'other', names: [],
    } });
    await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-01-01', description: 'Coffee',
      category: 'Food', amount: 500, payerId: group.members[0].id, method: 'equal',
      shares: [{ memberId: group.members[0].id, amount: 500 }],
    } });
    await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'addPersonal', direction: 'spent', person: null, amount: 100, reason: 'Tea',
      category: 'Food', tag: null, date: '2026-01-01', dueDate: null,
    } });
    await social(owner, { type: 'directory' });
    await social(owner, { type: 'profile', account: {
      username: 'owner', email: '', phone: '', visibility: privateVisibility(), setupComplete: true,
    } });
    await db.query('INSERT INTO splitdvide_private.reminder_preferences (account_id, alerts) VALUES ($1, true)', [owner.id]);
    await db.query('INSERT INTO splitdvide_private.reminder_queue (account_id, kind, ref, due_date) VALUES ($1, \'loan\', \'x\', \'2026-01-01\')', [owner.id]);
    await db.query(`INSERT INTO splitdvide_private.recurring_rules
      (id, group_id, expense_id, created_by, interval, next_date, anchor) VALUES ($1, $2, 'missing', $3, 'monthly', '2026-01-01', 1)`,
      [randomUUID(), group.id, owner.id]);
    await ledger.deleteAccount(owner);
    await db.exec('RESET ROLE');
    expect((await db.query('SELECT id FROM splitdvide_private.accounts')).rows).toEqual([]);
    expect((await db.query('SELECT id FROM splitdvide_private.groups')).rows).toEqual([]);
    expect((await db.query('SELECT id FROM splitdvide_private.personal_entries')).rows).toEqual([]);
    expect((await db.query('SELECT id FROM splitdvide_private.social_profiles')).rows).toEqual([]);
    expect((await db.query('SELECT account_id FROM splitdvide_private.reminder_preferences')).rows).toEqual([]);
    expect((await db.query('SELECT id FROM splitdvide_private.reminder_queue')).rows).toEqual([]);
    expect((await db.query('SELECT id FROM splitdvide_private.recurring_rules')).rows).toEqual([]);
    await db.exec('SET ROLE splitdvide_runtime');

    const shared = await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'createGroup', name: 'Shared', theme: 'other', names: ['Guest'],
    } });
    const sharedGroup = shared.groups[0];
    const target = { groupId: sharedGroup.id, memberId: sharedGroup.members[1].id };
    const { token } = await ledger.issue(owner, target);
    await ledger.claim(guest, token);
    await expect(ledger.deleteAccount(owner)).rejects.toMatchObject({ code: 'shared' });
    await expect(ledger.read(owner)).resolves.toMatchObject({ groups: [{ name: 'Shared' }] });
  });
});
