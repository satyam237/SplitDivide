import { describe, expect, it } from 'vitest';
import { ledgerSchema } from '../contracts/ledger';
import { preview } from '../fixtures/preview';
import { apply } from './apply';
import { expenseUpdates } from './expense-edits';
import { positions, spending, suggestions } from './money';

function settledBill() {
  const ledger = preview();
  const group = ledger.groups[2];
  const bill = group.entries[0];
  if (bill.kind !== 'expense') throw new Error('Expected dinner bill');
  const paid = apply(ledger, {
    type: 'recordPayment', groupId: group.id, revision: group.revision,
    from: 'friends-1', to: group.viewerId, amount: 45_000,
  }, 'payment');
  const command = {
    ...bill, type: 'editExpense' as const, expenseId: bill.id,
    groupId: group.id, revision: group.revision + 1,
  };
  return { paid, command };
}

describe('expense revisions', () => {
  it('credits an overpayment and preserves each notification across subsequent edits', () => {
    const { paid, command } = settledBill();
    const less = apply(paid, { ...command, amount: 120_000 }, 'first');
    const group = less.groups[2];
    expect(group.sample).toBe(false);
    expect(positions(group).map(m => m.net)).toEqual([45_000, 15_000, -30_000, -30_000]);
    expect(suggestions(group)).toContainEqual(expect.objectContaining({ to: 'friends-1', amount: 15_000 }));
    const more = ledgerSchema.parse(apply(less, {
      ...command, amount: 200_001, revision: group.revision, version: 2,
    }, 'second'));
    const notices = expenseUpdates([{ ...more.groups[2], viewerId: 'friends-1' }]);
    expect(notices.map(n => [n.version, n.edit.before.amount, n.after.amount, n.impact.before, n.impact.after]))
      .toEqual([[3, 120_000, 200_001, 15_000, -5_000], [2, 180_000, 120_000, 0, 15_000]]);
    expect(more.groups.slice(0, 2)).toEqual(paid.groups.slice(0, 2));
    expect(spending(paid.groups[2])).toBe(180_000);
  });

  it('notifies the previous payer and removed participants but not uninvolved members', () => {
    const { paid, command } = settledBill();
    const group = paid.groups[2];
    group.members.push({ id: 'extra', name: 'Another' });
    const updated = apply(paid, {
      ...command, payerId: 'friends-2', shares: command.shares.slice(0, 3),
    }, 'changed').groups[2];
    const forViewer = (viewerId: string) => expenseUpdates([{ ...updated, viewerId }]);
    expect(forViewer('friends-0')).toHaveLength(1);
    expect(forViewer('friends-2')).toHaveLength(1);
    expect(forViewer('friends-3')[0].impact.after).toBe(0);
    expect(forViewer('extra')).toEqual([]);
    expect(positions(updated).reduce((sum, m) => sum + m.net, 0)).toBe(0);
  });

  it('rejects payment edits, non-creators, stale drafts, no-ops and invalid shares without mutating the ledger', () => {
    const { paid, command } = settledBill();
    const group = paid.groups[2];
    const snapshot = structuredClone(paid);
    expect(() => apply(paid, command, 'unchanged')).toThrow(/Make a change/);
    expect(() => apply(paid, { ...command, expenseId: 'payment' }, 'wrong')).toThrow(/not found/);
    expect(() => apply(paid, { ...command, version: 3 }, 'stale')).toThrow(/changed/);
    expect(() => apply(paid, { ...command, method: 'exact', amount: 500 }, 'bad')).toThrow(/add up/);
    expect(() => apply({ ...paid, groups: [{ ...group, viewerId: 'friends-1' }] }, command, 'denied')).toThrow(/creator/);
    expect(paid).toEqual(snapshot);
  });
});
