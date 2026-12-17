import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Expense, Ledger, WriteRequest } from '../contracts/ledger';
import { positions, spending } from '../domain/money';
import { previewClient } from './preview';

function goa(ledger: Ledger) {
  const group = ledger.groups.find(group => group.id === 'goa');
  if (!group) throw new Error('The Goa preview group is missing.');
  return group;
}

function repayment(ledger: Ledger, amount: number): WriteRequest {
  const group = goa(ledger);
  const rahul = group.members.find(member => member.name === 'Rahul');
  if (!rahul) throw new Error('Rahul is missing from the Goa group.');
  return {
    operationId: crypto.randomUUID(),
    command: { type: 'recordPayment', groupId: group.id, revision: group.revision,
      from: rahul.id, to: group.viewerId, amount },
  };
}

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
  // Exercise the preview's local storage path without a browser's Web Locks API.
  vi.stubGlobal('navigator', {});
});

afterEach(() => vi.unstubAllGlobals());

describe('preview repayment writes', () => {
  it('stores personal records in the device snapshot without touching groups', async () => {
    const before = await previewClient.read();
    const added = await previewClient.write({ operationId: crypto.randomUUID(), command: {
      type: 'addPersonal', direction: 'owed', person: 'Riya', amount: 30_000, reason: 'Concert ticket',
      category: 'Other', tag: null, date: '2026-04-18', dueDate: null,
    } });
    expect(added.personal).toHaveLength(1);
    expect(added.groups).toEqual(before.groups);
    const settled = await previewClient.write({ operationId: crypto.randomUUID(), command: {
      type: 'settlePersonal', id: added.personal[0].id, version: 1, settled: true,
    } });
    expect(settled.personal[0].settledAt).toBeTruthy();
    expect((await previewClient.read()).personal[0].settledAt).toBeTruthy();
  });

  it('retries a lost response exactly once and rejects different content under the same operation ID', async () => {
    const initial = await previewClient.read();
    const payment = repayment(initial, 20_000);
    await previewClient.write(payment); // Pretend the caller never got the response.
    const replay = await previewClient.write(payment);
    const group = goa(replay);

    expect(group.revision).toBe(goa(initial).revision + 1);
    expect(group.entries.filter(entry => entry.kind === 'payment')).toEqual([
      expect.objectContaining({ id: payment.operationId, amount: 20_000 }),
    ]);
    expect(positions(group).map(member => member.net)).toEqual([80_000, -30_000, -50_000]);
    expect(spending(group)).toBe(600_000);

    // The changed payment would be valid at the current revision with a fresh ID.
    const changed = repayment(replay, 10_000);
    await expect(previewClient.write({ ...changed, operationId: payment.operationId }))
      .rejects.toThrow('Request already used for a different change.');
    expect(await previewClient.read()).toEqual(replay);
  });

  it('persists an expense revision and void with replay protection and history', async () => {
    const initial = await previewClient.read();
    const group = goa(initial);
    const hotel = group.entries.find((entry): entry is Expense => entry.kind === 'expense' && entry.description === 'Hotel stay');
    if (!hotel) throw new Error('The hotel fixture is missing.');
    const revise: WriteRequest = { operationId: crypto.randomUUID(), command: {
      type: 'reviseExpense', groupId: group.id, revision: group.revision, id: hotel.id, version: hotel.version,
      date: hotel.date, description: hotel.description, category: hotel.category, amount: 330_000,
      payerId: hotel.payerId, method: 'equal', shares: hotel.shares.map(s => ({ memberId: s.memberId, amount: 0 })),
    } };
    const revised = await previewClient.write(revise);
    await expect(previewClient.write(revise)).resolves.toEqual(revised);

    const voided = await previewClient.write({ operationId: crypto.randomUUID(), command: {
      type: 'voidExpense', groupId: group.id, revision: revised.groups[0].revision,
      id: hotel.id, version: 2, reason: 'Wrong amount',
    } });
    const stored = await previewClient.read();
    expect(stored).toEqual(voided);
    const entry = goa(stored).entries.find(candidate => candidate.id === hotel.id);
    if (entry?.kind !== 'expense') throw new Error('Expected the voided expense.');
    expect(entry.voided?.reason).toBe('Wrong amount');
    expect(entry.history?.map(r => r.action)).toEqual(['created', 'revised', 'voided']);
    expect(spending(goa(stored))).toBe(300_000);
  });

  it('rejects a second settlement from the same revision and keeps the winning payment', async () => {
    const draftA = await previewClient.read();
    const draftB = await previewClient.read();
    const winner = repayment(draftA, 50_000);
    const stale = repayment(draftB, 50_000);
    const committed = await previewClient.write(winner);

    await expect(previewClient.write(stale)).rejects.toThrow('This group changed.');
    await expect(previewClient.write(repayment(committed, 50_000)))
      .rejects.toThrow('Check the payment direction and outstanding balances.');

    const stored = await previewClient.read();
    expect(stored).toEqual(committed);
    expect(goa(stored).entries.filter(entry => entry.kind === 'payment')).toEqual([
      expect.objectContaining({ id: winner.operationId, amount: 50_000 }),
    ]);
    expect(positions(goa(stored)).map(member => member.net)).toEqual([50_000, 0, -50_000]);
    expect(spending(goa(stored))).toBe(600_000);
  });
});
