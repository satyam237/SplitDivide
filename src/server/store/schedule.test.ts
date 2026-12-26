import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { PGlite, types } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Account } from '../../contracts/shared';
import { createSharedStore, type Connection } from './store';
import { createScheduleStore, runReminderJob } from './schedule';

const owner: Account = { id: 'schedule-owner', displayName: 'Owner' };
const guest: Account = { id: 'schedule-guest', displayName: 'Rahul' };
let db: PGlite;
let ledger: ReturnType<typeof createSharedStore>;
let schedule: ReturnType<typeof createScheduleStore>;
let database: Parameters<typeof createScheduleStore>[0];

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
  database = { ...connection(db), transaction: fn => db.transaction(tx => fn(connection(tx))) };
  ledger = createSharedStore(database);
  schedule = createScheduleStore(database);
}, 30_000);
afterAll(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('RESET ROLE; TRUNCATE splitdvide_private.accounts, splitdvide_private.groups, splitdvide_private.reminder_queue, splitdvide_private.rate_limits CASCADE; SET ROLE splitdvide_runtime');
});

async function setup() {
  const { groups: [group] } = await ledger.write(owner, {
    operationId: randomUUID(), command: { type: 'createGroup', name: 'Bills', theme: 'home', names: ['Rahul'] },
  });
  const target = { groupId: group.id, memberId: group.members[1].id };
  const { token } = await ledger.issue(owner, target);
  await ledger.claim(guest, token);
  const latest = (await ledger.read(owner)).groups[0];
  const written = await ledger.write(owner, {
    operationId: randomUUID(), command: {
      type: 'addExpense', groupId: group.id, revision: latest.revision, date: '2026-01-01',
      description: 'Rent', category: 'Bills', amount: 20_000, payerId: group.viewerId, method: 'equal',
      shares: [{ memberId: group.members[0].id, amount: 0 }, { memberId: group.members[1].id, amount: 0 }],
    },
  });
  const expense = written.groups[0].entries[0];
  return { group: written.groups[0], target, expense };
  // Ensure the setup group is the latest revision after invite claim.
}

describe('shared schedules and reminder job', () => {
  it('deletes a group for everyone, including receipts, recurring expenses and reminders, and notifies both accounts', async () => {
    const { group, target, expense } = await setup();
    const groupId = group.id;
    const { rules: [rule] } = await schedule.write(owner, {
      type: 'createRule', groupId, expenseId: expense.id, interval: 'monthly', date: '2026-01-31',
    });
    await db.query(`INSERT INTO splitdvide_private.reminder_queue (account_id, kind, ref, due_date)
      VALUES ($1, 'recurring', $2, '2026-01-31')`, [owner.id, rule.id]);
    const attachment = await ledger.putAttachment(owner, groupId, {
      bytes: new Uint8Array(Buffer.from('%PDF-1.4')), name: 'rent.pdf', mime: 'application/pdf',
    });
    const { groups: [promoted] } = await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'setMemberAccess', groupId, revision: group.revision, membersCanAdd: false, adminIds: [target.memberId],
    } });
    await db.exec('RESET ROLE; TRUNCATE realtime.messages; SET ROLE splitdvide_runtime');
    await ledger.write(guest, { operationId: randomUUID(), command: { type: 'deleteGroup', groupId, revision: promoted.revision } });
    expect((await ledger.read(owner)).groups).toEqual([]);
    expect((await ledger.read(guest)).groups).toEqual([]);
    expect((await schedule.read(owner)).rules).toEqual([]);
    await expect(ledger.getAttachment(owner, attachment.id)).rejects.toMatchObject({ code: 'forbidden' });
    for (const table of ['groups', 'members', 'entries', 'attachments', 'recurring_rules', 'reminder_queue']) {
      expect((await db.query(`SELECT 1 FROM splitdvide_private.${table}`)).rows).toEqual([]);
    }
    await db.exec('RESET ROLE');
    expect((await db.query('SELECT DISTINCT topic FROM realtime.messages')).rows).toHaveLength(2);
  });

  it('syncs recurring rules and advances or cancels them for group members', async () => {
    const { group, expense } = await setup();
    const created = await schedule.write(owner, {
      type: 'createRule', groupId: group.id, expenseId: expense.id, interval: 'monthly', date: '2026-01-31',
    });
    expect(created.rules).toHaveLength(1);
    const rule = created.rules[0];
    expect(rule.anchor).toBe(31);
    expect((await schedule.read(guest)).rules).toEqual([rule]);
    const advanced = await schedule.write(guest, { type: 'advanceRule', id: rule.id, date: '2026-01-31' });
    expect(advanced.rules[0].date).toBe('2026-02-28');
    await expect(schedule.write(guest, { type: 'advanceRule', id: rule.id, date: '2026-01-31' }))
      .rejects.toMatchObject({ code: 'conflict' });
    const cancelled = await schedule.write(owner, { type: 'cancelRule', id: rule.id });
    expect(cancelled.rules).toEqual([]);
  });

  it('pauses a recurring rule when a participant leaves and hides it from the removed member', async () => {
    const { group, expense, target } = await setup();
    await schedule.write(owner, { type: 'createRule', groupId: group.id, expenseId: expense.id,
      interval: 'weekly', date: '2026-01-01' });
    // Settle Rahul's half so he can be removed; the historical expense keeps his member ID.
    const guestBefore = await ledger.read(guest);
    const guestGroup = guestBefore.groups[0];
    const ownerGroup = (await ledger.read(owner)).groups[0];
    await ledger.write(guest, { operationId: randomUUID(), command: {
      type: 'recordPayment', groupId: group.id, revision: guestGroup.revision,
      from: guestGroup.viewerId, to: ownerGroup.viewerId, amount: 10_000,
    } });
    const latest = (await ledger.read(owner)).groups[0];
    const removed = await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'removeMember', groupId: group.id, revision: latest.revision, memberId: target.memberId,
    } });
    expect(removed.groups[0].members.find(member => member.id === target.memberId)?.removedAt).toBeTruthy();
    await expect(ledger.read(guest)).resolves.toMatchObject({ groups: [] });
    expect((await schedule.read(owner)).rules).toEqual([]);
  });

  it('queues due reminders only outside quiet hours and respects cooldown and settled records', async () => {
    const { group, expense } = await setup();
    const rule = (await schedule.write(owner, { type: 'createRule', groupId: group.id, expenseId: expense.id,
      interval: 'monthly', date: '2026-01-01' })).rules[0];
    const hour = new Date().getUTCHours();
    await schedule.write(owner, { type: 'preferences', alerts: true, quietStart: hour, quietEnd: (hour + 1) % 24,
      cooldownMinutes: 60, timezone: 'UTC' });
    expect(await runReminderJob(database)).toEqual({ queued: 0 });
    await schedule.write(owner, { type: 'preferences', alerts: true, quietStart: 0, quietEnd: 0,
      cooldownMinutes: 60, timezone: 'UTC' });
    // A settled loan and a due open loan: only the open loan is queued.
    await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'addPersonal', direction: 'lent', person: 'Aman', amount: 500, reason: 'Train',
      category: 'Loan', tag: null, date: '2026-01-01', dueDate: '2026-01-02',
    } });
    await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'addPersonal', direction: 'lent', person: 'Dev', amount: 700, reason: 'Bus',
      category: 'Loan', tag: null, date: '2026-01-01', dueDate: '2026-01-02',
    } });
    const personal = (await ledger.read(owner)).personal;
    await ledger.write(owner, { operationId: randomUUID(), command: {
      type: 'settlePersonal', id: personal[0].id, version: personal[0].version, settled: true,
    } });
    expect(await runReminderJob(database)).toEqual({ queued: 1 });
    expect(await runReminderJob(database)).toEqual({ queued: 0 });
    const queue = await db.query<{ kind: string; ref: string }>(
      'SELECT kind, ref FROM splitdvide_private.reminder_queue');
    expect(queue.rows).toHaveLength(2);
    expect(queue.rows.map(row => row.kind)).toEqual(['recurring', 'loan']);
    expect(rule.id).toBeTruthy();
  });
});
