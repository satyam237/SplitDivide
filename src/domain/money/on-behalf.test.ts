import { describe, expect, it } from 'vitest';
import { commandSchema, ledgerSchema, type Command, type Ledger, type Payment } from '../../contracts/ledger';
import { apply } from '../apply';
import { expenseGuests, myBalance, positions, spending, suggestions } from './index';

const groupId = 'family';
const [me, rahul, brother] = ['family-0', 'family-1', 'family-2'];
const initial = apply({ profile: 'Me', groups: [] }, {
  type: 'createGroup', name: 'Family', theme: 'food', names: ['Rahul', 'Brother'],
}, groupId);
const bill = {
  type: 'addExpense', groupId, revision: 0, payerId: rahul, amount: 30_000, date: '2026-04-18',
  description: 'Lunch', category: 'Food', method: 'equal',
  shares: [me, rahul, brother].map(memberId => ({ memberId, amount: 0 })),
} satisfies Command;
const lunch = apply(initial, bill, 'lunch');
const part = (memberId: string, amount: number) => ({ memberId, amount });
const payment = { from: me, to: rahul, amount: 6001, allocations: [part(brother, 6001)] };
const nets = (ledger: Ledger) => positions(ledger.groups[0]).map(m => m.net);
function record(ledger: Ledger, transfer: Payment) {
  const command = commandSchema.parse({ type: 'recordPayment', groupId, revision: ledger.groups[0].revision, ...transfer });
  return ledgerSchema.parse(apply(ledger, command, crypto.randomUUID()));
}

describe('pay on behalf', () => {
  it('credits only the brother and Rahul, then settles both shares in one transfer', () => {
    const partial = record(lunch, payment);
    expect(nets(partial)).toEqual([-10_000, 13_999, -3999]);
    expect(myBalance(partial.groups[0])).toBe(-10_000);
    expect(partial.groups[0].entries[0]).toMatchObject({ ...payment, creatorId: me });
    expect(() => record(partial, payment)).toThrow();
    const done = record(partial, { ...payment, amount: 13_999, allocations: [part(me, 10_000), part(brother, 3999)] });
    expect(nets(done)).toEqual([0, 0, 0]);
    expect(suggestions(done.groups[0])).toEqual([]);
    expect(spending(done.groups[0])).toBe(30_000);
    expect(done.groups[0].entries).toHaveLength(3);
    expect(nets(lunch)).toEqual([-10_000, 20_000, -10_000]);
  });

  it('allows an already settled sender and the actual recipient to record the same event', () => {
    const settled = record(lunch, { from: me, to: rahul, amount: 10_000 });
    const asRahul = { ...settled, groups: [{ ...settled.groups[0], viewerId: rahul }] };
    expect(nets(record(settled, payment))).toEqual([0, 3999, -3999]);
    expect(nets(record(asRahul, payment))).toEqual([0, 3999, -3999]);
    expect(() => record({ ...settled, groups: [{ ...settled.groups[0], viewerId: brother }] }, payment)).toThrow();
  });

  it('rejects forged, duplicate, invalid, unbalanced and excessive allocations', () => {
    for (const patch of [
      { from: 'outside' }, { from: brother }, { to: me }, { to: 'other-group' },
      { allocations: [] }, { allocations: [part('foreign', 6001)] }, { allocations: [part(rahul, 6001)] },
      { allocations: [part(brother, 6000)] }, { allocations: [part(brother, 6000), part(brother, 1)] },
      { allocations: [part(me, -1), part(brother, 6002)] }, { allocations: [part(brother, 6001), part(me, 0)] },
      { amount: 10_001, allocations: [part(brother, 10_001)] },
    ]) expect(() => record(lunch, { ...payment, ...patch })).toThrow();
    // Brother owes enough, but Rahul is not the only creditor.
    const split = apply(lunch, { ...bill, revision: 1, amount: 12_000, payerId: me,
      shares: [part(rahul, 0)] }, 'another');
    expect(() => record(split, { ...payment, amount: 8001, allocations: [part(brother, 8001)] })).toThrow();
  });

  it('scopes guests to one bill, preserves the recorded credit through edits and isolates repeats', () => {
    const shares = [part(me, 11_000), { ...part('guest-01', 12_000), guestName: '' },
      { ...part('guest-02', 7000), guestName: 'Brother' }];
    const guestBill = { ...bill, shares, method: 'exact' as const };
    const first = apply(initial, guestBill, 'one');
    const [anonymous, named] = expenseGuests(first.groups[0]);
    expect(first.groups[0].members).toEqual(initial.groups[0].members);
    expect(nets(first)).toEqual([-11_000, 30_000, 0, -12_000, -7000]);
    const paid = record(first, { ...payment, amount: 19_000, allocations: [part(anonymous.id, 12_000), part(named.id, 7000)] });
    expect(nets(paid)).toEqual([-11_000, 11_000, 0, 0, 0]);
    const edit = { ...guestBill, type: 'editExpense' as const, expenseId: 'one', revision: 2, version: 1, description: 'Picnic' };
    expect(() => apply(paid, { ...edit, shares: [part(me, 30_000)] }, 'remove')).toThrow(/guest/i);
    const revised = apply(paid, edit, 'edit');
    expect(nets(revised)).toEqual(nets(paid));
    const again = apply(revised, { ...guestBill, revision: 3 }, 'two');
    expect(nets(again)).toEqual([-22_000, 41_000, 0, 0, 0, -12_000, -7000]);
    expect(() => apply(again, { ...bill, revision: 4, shares: [part(anonymous.id, 0)] }, 'bad')).toThrow();
    expect(() => record(again, { ...payment, allocations: [part(anonymous.id, payment.amount)] })).toThrow();
  });
});
