import { describe, expect, it } from 'vitest';
import type { Command, Group, Payment } from '../../contracts/ledger';
import { apply } from '../apply';
import { leaderPlan, paymentLimit, positions, spending, suggestions } from './index';

const ids = ['leader', 'rahul', 'priya', 'dev'];
const [leader, rahul, priya, dev] = ids;
function start(): Group {
  return { id: 'trip', name: 'Trip', theme: 'trip', currency: 'INR', ownerId: leader, viewerId: leader,
    members: ids.map(id => ({ id, name: id })), entries: [], revision: 0, sample: false };
}
function write(group: Group, command: Command) {
  return apply({ profile: 'Leader', groups: [group], personal: [] }, command, crypto.randomUUID()).groups[0];
}
function bill(group: Group, payerId: string, amount: number, exact?: number[]) {
  return write(group, { type: 'addExpense', groupId: group.id, revision: group.revision, description: 'Stay',
    category: 'Stay', date: '2026-01-01', amount, payerId, method: exact ? 'exact' : 'equal',
    shares: ids.map((memberId, i) => ({ memberId, amount: exact?.[i] ?? 0 })) });
}
function route(group: Group, mode: 'direct' | 'leader' = 'leader') {
  return write(group, { type: 'setSettlementRoute', groupId: group.id, revision: group.revision, mode });
}
function pay(group: Group, from: string, to: string, amount: number) {
  return write(group, { type: 'recordPayment', groupId: group.id, revision: group.revision, from, to, amount });
}
function trip() {
  return bill(bill(bill(start(), leader, 100_000), priya, 150_000), dev, 50_000);
}
function checkPlan(group: Group, expected: Payment[]) {
  const plan = leaderPlan(group);
  expect(suggestions(group)).toEqual(expected);
  expect(plan.collect - plan.distribute).toBe(plan.leader.net);
  expect(positions(group).reduce((sum, p) => sum + p.net, 0)).toBe(0);
}

describe('settle through the group creator', () => {
  it('routes the ₹3,000 example, allowing a payout first and partial receipts larger than the leader credit', () => {
    const before = trip();
    let group = route(before);
    expect(group.entries).toEqual(before.entries);
    expect(positions(group).map(p => p.net)).toEqual([25000, -75000, 75000, -25000]);
    checkPlan(group, [
      { from: rahul, to: leader, amount: 75000 }, { from: leader, to: priya, amount: 75000 },
      { from: dev, to: leader, amount: 25000 },
    ]);
    expect(leaderPlan(group)).toMatchObject({ collect: 100000, distribute: 75000, own: 25000 });
    group = pay(group, leader, priya, 37501);
    group = pay(group, rahul, leader, 50000);
    checkPlan(group, [
      { from: rahul, to: leader, amount: 25000 }, { from: leader, to: priya, amount: 37499 },
      { from: dev, to: leader, amount: 25000 },
    ]);
    expect(leaderPlan(group).progress.get(priya)).toEqual({ paid: 0, received: 37501 });
    expect(leaderPlan(group).own).toBe(25000);
    for (const p of suggestions(group)) group = pay(group, p.from, p.to, p.amount);
    checkPlan(group, []);
    expect(positions(group).every(p => p.net === 0)).toBe(true);
    expect(spending(group)).toBe(300000);
    expect(leaderPlan(group).own).toBe(25000);
  });

  it('keeps zero-net and debtor leaders in the route with exact odd-paise shares', () => {
    const even = route(bill(start(), priya, 10001, [0, 8001, 2000, 0]));
    checkPlan(even, [{ from: rahul, to: leader, amount: 8001 }, { from: leader, to: priya, amount: 8001 }]);
    const owes = route(bill(start(), priya, 10001, [1001, 7000, 2000, 0]));
    checkPlan(owes, [{ from: rahul, to: leader, amount: 7000 }, { from: leader, to: priya, amount: 8001 }]);
    expect(leaderPlan(owes).own).toBe(-1001);
    expect(paymentLimit(owes, leader, priya)).toBe(8001);
    expect(paymentLimit(owes, rahul, leader)).toBe(7000);
  });

  it('routes only the assigned debt when the payer absorbs an exact-split shortfall', () => {
    const initial = route(start());
    const group = write(initial, { type: 'addExpense', groupId: initial.id, revision: initial.revision,
      description: 'Lunch', category: 'Food', date: '2026-01-01', amount: 10001, payerId: priya,
      method: 'exact', shares: [{ memberId: rahul, amount: 6002 }] });
    checkPlan(group, [{ from: rahul, to: leader, amount: 6002 }, { from: leader, to: priya, amount: 6002 }]);
    expect(leaderPlan(group).own).toBe(0);
    expect(() => pay(group, leader, priya, 6003)).toThrow(/direction/);
    const settled = pay(pay(group, rahul, leader, 6002), leader, priya, 6002);
    checkPlan(settled, []);
    expect(spending(settled)).toBe(10001);
  });

  it('keeps previous direct payments, restarts progress, and reverses only a voided payment', () => {
    const before = pay(trip(), rahul, leader, 1234);
    const routed = route(before);
    expect(leaderPlan(routed).progress.size).toBe(0);
    expect(paymentLimit(routed, rahul, leader)).toBe(73766);
    let group = pay(routed, rahul, leader, 5500);
    const payment = group.entries[0];
    expect(payment).toMatchObject({ kind: 'payment', settlementId: routed.settlement?.id });
    const direct = route(group, 'direct');
    expect(direct.entries).toEqual(group.entries);
    expect(positions(direct)).toEqual(positions(group));
    expect(paymentLimit(direct, rahul, leader)).toBe(18266);
    group = route(direct);
    expect(leaderPlan(group).progress.size).toBe(0);
    group = write(group, { type: 'voidPayment', groupId: group.id, revision: group.revision,
      id: payment.id, version: payment.version, reason: 'Payment failed' });
    expect(positions(group)).toEqual(positions(before));
    expect(paymentLimit(group, rahul, leader)).toBe(73766);
    expect(spending(group)).toBe(300000);
  });

  it('recomputes progress after a void, a new expense, and an expense correction', () => {
    let group = pay(route(trip()), leader, priya, 25000);
    group = write(group, { type: 'voidPayment', groupId: group.id, revision: group.revision,
      id: group.entries[0].id, version: 1, reason: 'Duplicate' });
    expect(leaderPlan(group).progress.size).toBe(0);
    expect(paymentLimit(group, leader, priya)).toBe(75000);
    group = bill(group, rahul, 80000, [0, 0, 80000, 0]);
    expect(paymentLimit(group, leader, rahul)).toBe(5000);
    expect(paymentLimit(group, priya, leader)).toBe(5000);
    group = write({ ...group, viewerId: rahul }, { type: 'reviseExpense', groupId: group.id, revision: group.revision, id: group.entries[0].id,
      version: 1, category: 'Food', description: 'Correction', date: '2026-01-01', amount: 10001, payerId: rahul,
      method: 'exact', shares: [{ memberId: priya, amount: 10001 }] });
    expect(paymentLimit(group, rahul, leader)).toBe(64999);
    expect(paymentLimit(group, leader, priya)).toBe(64999);
  });

  it('rejects unauthorized switches, stale plans, unrelated, reversed and oversized payments', () => {
    const initial = trip();
    expect(() => route({ ...initial, viewerId: rahul })).toThrow(/creator/);
    expect(() => route(initial, 'direct')).toThrow(/already active/);
    const group = route(initial);
    expect(() => write(group, { type: 'recordPayment', groupId: group.id, revision: initial.revision,
      from: rahul, to: leader, amount: 1 })).toThrow(/changed/);
    for (const [from, to] of [[priya, leader], [leader, rahul], [rahul, priya], [leader, leader], [leader, 'outsider']]) {
      expect(() => pay({ ...group, viewerId: from }, from, to, 1)).toThrow(/direction/);
    }
    expect(() => pay({ ...group, viewerId: dev }, rahul, leader, 1)).toThrow(/direction/);
    expect(() => pay(group, rahul, leader, 75001)).toThrow(/direction/);
    expect(() => pay(group, leader, priya, 75001)).toThrow(/direction/);
    expect(() => pay(group, leader, priya, 0)).toThrow(/direction/);
  });
});
