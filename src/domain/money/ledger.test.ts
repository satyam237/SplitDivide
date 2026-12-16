import { describe, expect, it } from 'vitest';
import { commandSchema, ledgerSchema } from '../../contracts/ledger';
import { preview } from '../../fixtures/preview';
import { apply } from '../apply';
import { parseMoney, positions, spending, splitEqual, suggestions } from './index';

describe('INR ledger', () => {
  it('preserves paise, rejects invalid precision and validates fixtures', () => {
    expect(parseMoney('10.01')).toBe(1001);
    for (const input of ['0', '-2', '1e4', '3.141', '1000000000', 'NaN']) expect(parseMoney(input)).toBeNull();
    expect(ledgerSchema.safeParse(preview()).success).toBe(true);
    expect(commandSchema.safeParse({ type: 'createGroup', name: ' ', theme: 'trip', names: [] }).success).toBe(false);
  });

  it('distributes the last paise deterministically, even for very small amounts', () => {
    expect(splitEqual(10000, ['c', 'a', 'b']).map(s => s.amount)).toEqual([3334, 3333, 3333]);
    for (let total = 1; total < 500; total++) {
      const shares = splitEqual(total, ['z', 'a', 'b']);
      expect(shares).toEqual(splitEqual(total, ['a', 'b', 'z']));
      expect(shares.reduce((sum, s) => sum + s.amount, 0)).toBe(total);
    }
  });

  it('Goa: partial and full repayments never change the group total', () => {
    let ledger = preview();
    const nets = () => positions(ledger.groups[0]).map(m => m.net);
    expect(nets()).toEqual([100000, -50000, -50000]);
    const pay = (from: string, amount: number) => {
      const group = ledger.groups[0];
      ledger = apply(ledger, { type: 'recordPayment', groupId: group.id, revision: group.revision, from, to: group.viewerId, amount }, crypto.randomUUID());
    };
    pay('goa-1', 20000);
    expect(nets()).toEqual([80000, -30000, -50000]);
    expect(() => pay('goa-1', 30001)).toThrow();
    pay('goa-1', 30000);
    pay('goa-2', 50000);
    expect(nets()).toEqual([0, 0, 0]);
    expect(spending(ledger.groups[0])).toBe(600000);
    expect(suggestions(ledger.groups[0])).toEqual([]);
  });

  it('rejects stale changes or participants from other groups', () => {
    const ledger = preview();
    const group = ledger.groups[0];
    const expense = group.entries[0];
    if (expense.kind !== 'expense') throw new Error('Missing fixture');
    const command = { ...expense, type: 'addExpense' as const, groupId: group.id, revision: group.revision };
    expect(() => apply(ledger, { ...command, revision: 0 }, 'retry')).toThrow(/changed/);
    expect(() => apply(ledger, { ...command, payerId: 'friends-2' }, 'foreign')).toThrow(/payer/);
    expect(() => apply(ledger, { ...command, shares: [{ amount: 123, memberId: 'flat-0' }] }, 'bad')).toThrow(/participants/);
  });
});
