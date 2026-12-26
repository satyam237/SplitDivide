import { expect, it } from 'vitest';
import type { Expense, PaymentEntry } from '../../contracts/ledger';
import { expensePositions, expenseTransfers } from './expense-payments';

it('splits an expense’s reimbursements among the people who actually fronted money', () => {
  const expense: Expense = { kind: 'expense', id: 'bill', creatorId: 'c', payerId: 'a',
    version: 1, date: '2026-04-18', createdAt: '2026-04-18T12:00:00Z',
    description: 'Dinner', category: 'Food', amount: 10_000, method: 'exact',
    payers: [{ memberId: 'a', amount: 6_000 }, { memberId: 'b', amount: 4_000 }],
    guests: [{ id: 'visitor', name: 'Visitor', amount: 500 }],
    shares: [{ memberId: 'b', amount: 2_000 }, { memberId: 'c', amount: 4_500 },
      { memberId: 'd', amount: 0 }, { memberId: 'a', amount: 3_000 }] };
  const transfers = [
    { from: 'c', to: 'a', amount: 2_500, refund: false },
    { from: 'c', to: 'b', amount: 2_000, refund: false },
  ];
  expect(expenseTransfers(expense)).toEqual(transfers);
  expect(expenseTransfers({ ...expense, shares: [...expense.shares].reverse(), payers: [...expense.payers!].reverse() }))
    .toEqual(transfers);
  expect(expenseTransfers({ ...expense, voided: { by: 'a', reason: 'Duplicate', at: expense.createdAt } })).toEqual([]);
});

it('keeps money with its actual recipient when the payer is corrected', () => {
  const expense: Expense = { kind: 'expense', id: 'bill', creatorId: 'a', payerId: 'c',
    version: 2, date: '2026-04-18', createdAt: '2026-04-18T12:00:00Z',
    description: 'Dinner', category: 'Food', amount: 10_000, method: 'exact',
    shares: [{ memberId: 'b', amount: 5_000 }, { memberId: 'c', amount: 5_000 }] };
  const payment: PaymentEntry = { id: 'paid', kind: 'payment', creatorId: 'b', version: 1, from: 'b', to: 'a',
    amount: 5_000, forExpenseId: expense.id, date: expense.date, createdAt: expense.createdAt };
  expect(expenseTransfers(expense, [payment])).toEqual([
    { from: 'b', to: 'c', amount: 5_000, refund: false },
    { from: 'a', to: 'b', amount: 5_000, refund: true },
  ]);
  expect(expensePositions(expense, [payment])).toEqual(new Map([['a', -5_000], ['b', 0], ['c', 5_000]]));
});
