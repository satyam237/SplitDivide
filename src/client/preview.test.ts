import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ledger, WriteRequest } from '../contracts/ledger';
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
