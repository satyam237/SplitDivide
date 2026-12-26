import { describe, expect, it } from 'vitest';
import { commandSchema, ledgerSchema, type Command, type Group } from '../../contracts/ledger';
import { apply } from '../apply';
import { myBalance, positions, spending, suggestions } from './index';
import { chronologicalEntries, earlierPayments } from './earlier-payments';

const date = '2025-01-01';
const start: Group = {
  id: 'group', name: 'Trip', theme: 'trip', currency: 'INR', viewerId: 'me', ownerId: 'me',
  members: ['me', 'rahul'].map(id => ({ id, name: id })), entries: [], revision: 0, sample: false,
};
function write(group: Group, command: Command, id: string = crypto.randomUUID()) {
  const ledger = apply({ profile: 'Me', groups: [group], personal: [] }, commandSchema.parse(command), id);
  return ledgerSchema.parse(ledger).groups[0];
}
function bill(group: Group, id: string, payerId: string, share: number, day = date) {
  return write(group, { type: 'addExpense', groupId: group.id, revision: group.revision, date: day,
    description: id, category: 'Food', payerId, amount: 2 * share, method: 'equal',
    shares: start.members.map(m => ({ memberId: m.id, amount: 0 })) }, id);
}
const lunch = bill(start, 'lunch', 'rahul', 2000);
const both = bill(lunch, 'dinner', 'me', 12000);
const payment = { type: 'recordEarlierPayment', groupId: both.id, revision: both.revision, date,
  beforeExpenseId: 'dinner', from: 'me', to: 'rahul', amount: 2000 } as const;

describe('payments made before a later split', () => {
  it('inserts a payment between same-day bills without changing either expense or faking the recording time', () => {
    expect(myBalance(both)).toBe(10000);
    expect(() => write(both, { ...payment, type: 'recordPayment' })).toThrow(/direction/);
    const paid = write(both, payment, 'paid');
    expect(chronologicalEntries(paid).map(e => e.id)).toEqual(['lunch', 'paid', 'dinner']);
    expect(paid.entries.slice(1)).toEqual(both.entries);
    expect(paid.entries[0].createdAt >= both.entries[0].createdAt).toBe(true);
    expect(spending(paid)).toBe(spending(both));
    expect(positions(paid).map(m => m.net)).toEqual([12000, -12000]);
    expect(suggestions(paid)).toEqual([{ from: 'rahul', to: 'me', amount: 12000 }]);
    expect(earlierPayments(paid)).toEqual([]);
    expect(() => write(paid, payment)).toThrow(/changed/);
    expect(() => write(paid, { ...payment, revision: paid.revision })).toThrow();
    const voided = write(paid, { type: 'voidPayment', id: 'paid', groupId: paid.id,
      revision: paid.revision, version: 1, reason: 'Wrong amount' });
    expect(myBalance(voided)).toBe(10000);
    expect(earlierPayments(voided)[0].payments[0].amount).toBe(2000);
  });

  it('supports partial receipts even when the current balance is zero', () => {
    const group = { ...bill(lunch, 'dinner', 'me', 2000, '2025-01-03'), viewerId: 'rahul' };
    expect(suggestions(group)).toEqual([]);
    const partial = write(group, { ...payment, amount: 1251, date: '2025-01-02' });
    expect(partial.entries[0]).toMatchObject({ date: '2025-01-02', creatorId: 'rahul' });
    expect(myBalance(partial)).toBe(-1251);
    expect(earlierPayments(partial)[0].payments[0].amount).toBe(749);
    expect(() => write(partial, { ...payment, amount: 750, revision: partial.revision })).toThrow(/direction/);
  });

  it('rejects invalid cutoffs, dates, directions, amounts and unrelated members', () => {
    for (const invalid of [{ beforeExpenseId: 'lunch' }, { beforeExpenseId: 'missing' }, { date: '2024-12-31' },
      { date: '2025-01-02' }, { from: 'rahul', to: 'me' }, { to: 'me' }, { to: 'unknown' }, { amount: 2001 }]) {
      expect(() => write(both, { ...payment, ...invalid })).toThrow();
    }
    const unrelated = { ...both, viewerId: 'sam', members: [...both.members, { id: 'sam', name: 'Sam' }] };
    expect(() => write(unrelated, payment)).toThrow();
    const removed = { ...both, members: both.members.map(m => m.id === 'rahul' ? { ...m, removedAt: new Date().toISOString() } : m) };
    expect(() => write(removed, payment)).toThrow();
    const voided = write(both, { type: 'voidExpense', groupId: both.id, revision: both.revision,
      id: 'dinner', version: 1, reason: 'Duplicate' });
    expect(() => write(voided, { ...payment, revision: voided.revision })).toThrow();
  });

  it('reserves later repayments, including across different cutoffs, but not opposite-direction receipts', () => {
    const third = bill(bill(lunch, 'dinner', 'rahul', 1000), 'cab', 'me', 12000);
    const paid = write(third, { ...payment, amount: 2500, beforeExpenseId: 'cab', revision: third.revision });
    expect(earlierPayments(paid).map(w => w.payments[0].amount)).toEqual([500, 500]);
    const finished = write(paid, { ...payment, revision: paid.revision, amount: 500 });
    expect(earlierPayments(finished)).toEqual([]);
    const received = write(both, { type: 'recordPayment', groupId: both.id, revision: both.revision,
      from: 'rahul', to: 'me', amount: 10000 });
    expect(myBalance(write(received, { ...payment, revision: received.revision }))).toBe(2000);
  });

  it('keeps the leader route and does not permit a direct payment between two other members', () => {
    const routed: Group = { ...both, ownerId: 'sam', members: [...both.members, { id: 'sam', name: 'Sam' }],
      settlement: { kind: 'settlementRoute', mode: 'leader', id: 'route', creatorId: 'sam', createdAt: new Date().toISOString() } };
    expect(() => write(routed, payment)).toThrow(/direction/);
    const paid = write(routed, { ...payment, to: 'sam' });
    expect(paid.entries[0]).toMatchObject({ settlementId: 'route' });
  });
});
