import { expect, it } from 'vitest';
import type { Expense, PaymentEntry } from '../../contracts/ledger';
import { positions } from '../../domain/money';
import { preview } from '../../fixtures/preview';
import { memberLedger } from './member-ledger';

it('shows only the selected member’s entries and accounts for co-payers and guest shares', () => {
  const group = preview().groups[0];
  const [me, coPayer, other] = group.members;
  const bill: Expense = {
    kind: 'expense', id: 'bill', creatorId: me.id, version: 1, description: 'Dinner', category: 'Food',
    date: '2026-04-10', createdAt: '2026-04-10T16:00:00Z', amount: 10000, method: 'exact', payerId: me.id,
    payers: [{ memberId: me.id, amount: 7500 }, { memberId: coPayer.id, amount: 2500 }],
    shares: [{ memberId: me.id, amount: 2000 }, { memberId: coPayer.id, amount: 7000 }],
    guests: [{ id: 'guest', name: 'Sam', amount: 1000 }],
  };
  group.entries = [bill];
  expect(memberLedger(group, me.id).lines[0]).toMatchObject({ paid: 7500, share: 3000, oneOff: 1000, impact: 4500 });
  expect(memberLedger(group, coPayer.id).lines[0]).toMatchObject({ paid: 2500, share: 7000, oneOff: 0, impact: -4500 });
  expect(memberLedger(group, other.id).lines).toEqual([]);

  group.entries = [{
    ...bill, rounding: 'up', amount: 9950, payers: [{ memberId: me.id, amount: 7450 }, { memberId: coPayer.id, amount: 2500 }],
  }];
  const rounded = memberLedger(group, me.id);
  expect(rounded.totals).toMatchObject({ paid: 7450, share: 3000, adjustment: 50 });
  expect(rounded.lines[0]).toMatchObject({ adjustment: 50, impact: 4500, balance: 4500 });
  expect(memberLedger(group, coPayer.id).lines[0]).toMatchObject({ adjustment: 0, impact: -4500 });
});

it('orders same-day entries by creation time and keeps voids visible without affecting balances', () => {
  const group = preview().groups[0];
  const [me, friend] = group.members;
  const payment: PaymentEntry = {
    kind: 'payment', id: 'payment', creatorId: me.id, version: 1, from: friend.id, to: me.id,
    date: '2026-04-10', createdAt: '2026-04-10T17:00:00Z', amount: 20000,
  };
  const voided = { at: '2026-04-11T12:00:00Z', by: me.id, reason: 'Duplicate' };
  const bill = { ...group.entries[2], date: payment.date, createdAt: '2026-04-10T16:00:00Z' };
  group.entries = [payment, { ...bill, id: 'void-bill', createdAt: '2026-04-10T16:30:00Z', voided },
    bill, { ...payment, id: 'void-payment', createdAt: '2026-04-10T18:00:00Z', voided }];
  const { lines, totals } = memberLedger(group, friend.id);
  expect(lines.map(line => line.balance)).toEqual([-80000, -80000, -100000, -100000]);
  expect(lines.map(line => line.impact)).toEqual([0, 20000, 0, -100000]);
  expect(totals).toEqual({ paid: 0, share: 100000, sent: 20000, received: 0, adjustment: 0 });
  for (const member of positions(group)) {
    expect(memberLedger(group, member.id).lines[0].balance).toBe(member.net);
  }
});
