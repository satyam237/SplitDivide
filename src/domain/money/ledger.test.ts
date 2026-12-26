import { describe, expect, it } from 'vitest';
import { commandSchema, ledgerSchema, type Command, type Expense } from '../../contracts/ledger';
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

  it('allows an exact split below the bill and gives the shortfall to the payer', () => {
    const created = apply(preview(), { type: 'createGroup', name: 'Subscriptions', theme: 'other', names: ['Rahul', 'Priya'] }, 'subs');
    const group = created.groups[0];
    const exact = (shares: { memberId: string; amount: number }[], operationId: string) => apply(created, {
      type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-01',
      description: 'Family plan', category: 'Bills', amount: 10_000, payerId: group.viewerId, method: 'exact', shares,
    }, operationId);
    expect(() => exact([{ memberId: group.members[1].id, amount: 8_000 },
      { memberId: group.members[2].id, amount: 3_000 }], 'over')).toThrow(/exceed/);

    const ledger = exact([{ memberId: group.members[1].id, amount: 1_000 },
      { memberId: group.members[2].id, amount: 2_000 }], 'short');
    const entry = ledger.groups[0].entries[0];
    if (entry.kind !== 'expense') throw new Error('Missing expense');
    expect(entry.shares).toEqual([
      { memberId: group.members[1].id, amount: 1_000 },
      { memberId: group.members[2].id, amount: 2_000 },
      { memberId: group.viewerId, amount: 7_000 },
    ]);
    expect(positions(ledger.groups[0]).map(m => m.net)).toEqual([3_000, -1_000, -2_000]);
    expect(positions(ledger.groups[0]).reduce((sum, m) => sum + m.net, 0)).toBe(0);
  });

  it('shares one expense with a one-off person and tracks their payment', () => {
    const created = apply(preview(), { type: 'createGroup', name: 'Dinner', theme: 'food', names: ['Rahul', 'Priya'] }, 'dinner');
    const group = created.groups[0];
    const guestId = 'guest-dev';
    const add = apply(created, { type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-01',
      description: 'Meal', category: 'Food', amount: 10_000, payerId: group.viewerId, method: 'equal',
      shares: group.members.map(m => ({ memberId: m.id, amount: 0 })),
      guests: [{ id: guestId, name: 'Dev', amount: 0, paidAt: null }] }, 'meal');
    const entry = add.groups[0].entries[0];
    if (entry.kind !== 'expense') throw new Error('Missing expense');
    expect(entry.guests).toEqual([{ id: guestId, name: 'Dev', amount: 2_500, paidAt: null }]);
    expect(entry.shares.map(s => s.amount)).toEqual([2_500, 2_500, 2_500]);
    expect(positions(add.groups[0]).map(m => m.net)).toEqual([5_000, -2_500, -2_500]);
    expect(positions(add.groups[0]).reduce((sum, m) => sum + m.net, 0)).toBe(0);
    expect(() => apply(created, { type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-01',
      description: 'Meal', category: 'Food', amount: 10_000, payerId: group.viewerId, method: 'exact',
      shares: group.members.map(m => ({ memberId: m.id, amount: 0 })),
      guests: [{ id: guestId, name: 'Dev', amount: 11_000, paidAt: null }] }, 'over')).toThrow(/one-off/i);

    // Only the person who added or paid the bill may tick a one-off payment.
    const memberView = { ...add, groups: [{ ...add.groups[0], viewerId: group.members[1].id }], personal: [] };
    expect(() => apply(memberView, { type: 'setGuestPaid', groupId: group.id, revision: add.groups[0].revision,
      id: entry.id, version: 1, guestId, paid: true }, 'tick-0')).toThrow(/added or paid/);
    const paid = apply(add, { type: 'setGuestPaid', groupId: group.id, revision: add.groups[0].revision,
      id: entry.id, version: 1, guestId, paid: true }, 'tick-1');
    const paidEntry = paid.groups[0].entries[0];
    expect(paidEntry.kind === 'expense' && paidEntry.guests?.[0].paidAt).toBeTruthy();

    // Editing with the same amount keeps the tick; changing it clears the tick.
    const revise = (guestAmount: number, operationId: string) => apply(paid, { type: 'reviseExpense',
      groupId: group.id, revision: paid.groups[0].revision, id: entry.id, version: 2, date: '2026-07-01',
      description: 'Meal', category: 'Food', amount: 10_000, payerId: group.viewerId, method: 'exact',
      shares: group.members.map(m => ({ memberId: m.id, amount: 1_000 })),
      guests: [{ id: guestId, name: 'Dev', amount: guestAmount, paidAt: null }] }, operationId);
    const kept = revise(2_500, 'revise-1').groups[0].entries[0];
    expect(kept.kind === 'expense' && kept.guests?.[0].paidAt).toBeTruthy();
    const cleared = revise(3_000, 'revise-2').groups[0].entries[0];
    expect(cleared.kind === 'expense' && cleared.guests?.[0]).toMatchObject({ amount: 3_000, paidAt: null });
  });

  it('stores receipt metadata on an expense, replaces it on revision and keeps it when voided', () => {
    const created = apply(preview(), { type: 'createGroup', name: 'Trip', theme: 'trip', names: ['Rahul'] }, 'trip');
    const group = created.groups[0];
    const first = { id: 'receipt-1', name: 'hotel.png', type: 'image/png' as const, size: 1_000 };
    const second = { id: 'receipt-2', name: 'bill.pdf', type: 'application/pdf' as const, size: 2_000 };
    const add: Command = { type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-07-01',
      description: 'Hotel', category: 'Stay', amount: 10_000, payerId: group.viewerId, method: 'equal',
      shares: group.members.map(m => ({ memberId: m.id, amount: 0 })), attachments: [first] };
    expect(() => apply(created, { ...add, attachments: [first, first] }, 'dup')).toThrow(/attachments/);
    const added = apply(created, add, 'expense-1');
    const entry = added.groups[0].entries[0];
    if (entry.kind !== 'expense') throw new Error('Missing expense');
    expect(entry.attachments).toEqual([first]);
    expect(entry.history?.[0].attachments).toEqual([first]);

    const revised = apply(added, { type: 'reviseExpense', groupId: group.id, revision: added.groups[0].revision,
      id: entry.id, version: 1, date: '2026-07-01', description: 'Hotel', category: 'Stay', amount: 10_000,
      payerId: group.viewerId, method: 'equal', shares: group.members.map(m => ({ memberId: m.id, amount: 0 })),
      attachments: [second] }, 'expense-2');
    const updated = revised.groups[0].entries[0];
    if (updated.kind !== 'expense') throw new Error('Missing revised expense');
    expect(updated.attachments).toEqual([second]);
    expect(updated.history?.map(item => item.attachments?.[0]?.id)).toEqual(['receipt-1', 'receipt-2']);

    const voided = apply(revised, { type: 'voidExpense', groupId: group.id, revision: revised.groups[0].revision,
      id: entry.id, version: 2, reason: 'Duplicate' }, 'expense-3');
    const kept = voided.groups[0].entries[0];
    expect(kept.kind === 'expense' && kept.attachments).toEqual([second]);
  });

  it('voids a payment only for its recorder and reopens the settled balance', () => {
    let ledger = preview();
    const group = ledger.groups[0];
    ledger = apply(ledger, { type: 'recordPayment', groupId: group.id, revision: group.revision,
      from: 'goa-1', to: group.viewerId, amount: 50_000 }, 'pay-1');
    expect(positions(ledger.groups[0]).map(m => m.net)).toEqual([50_000, 0, -50_000]);
    const payment = ledger.groups[0].entries.find(entry => entry.id === 'pay-1');
    if (payment?.kind !== 'payment') throw new Error('Missing payment');

    const guest = { ...ledger, groups: [{ ...ledger.groups[0], viewerId: 'goa-1' }], personal: [] };
    expect(() => apply(guest, { type: 'voidPayment', groupId: group.id, revision: ledger.groups[0].revision,
      id: payment.id, version: 1, reason: 'Wrong' }, 'pay-2')).toThrow(/Only the person/);
    expect(() => apply(ledger, { type: 'voidPayment', groupId: group.id, revision: ledger.groups[0].revision,
      id: payment.id, version: 2, reason: 'Wrong' }, 'pay-3')).toThrow(/latest version/);

    ledger = apply(ledger, { type: 'voidPayment', groupId: group.id, revision: ledger.groups[0].revision,
      id: payment.id, version: 1, reason: 'Recorded twice' }, 'pay-4');
    const voided = ledger.groups[0].entries.find(entry => entry.id === 'pay-1');
    expect(voided?.kind === 'payment' && voided.voided?.reason).toBe('Recorded twice');
    expect(voided?.version).toBe(2);
    expect(positions(ledger.groups[0]).map(m => m.net)).toEqual([100_000, -50_000, -50_000]);
    expect(spending(ledger.groups[0])).toBe(600_000);
    expect(suggestions(ledger.groups[0])).toHaveLength(2);
    expect(() => apply(ledger, { type: 'voidPayment', groupId: group.id, revision: ledger.groups[0].revision,
      id: payment.id, version: 2, reason: 'Again' }, 'pay-5')).toThrow(/already voided/);
  });

  it('revises and voids a bill with visible history while keeping every position conserved', () => {
    let ledger = preview();
    const group = ledger.groups[0];
    const hotel = group.entries.find((entry): entry is Expense => entry.kind === 'expense' && entry.description === 'Hotel stay');
    if (!hotel) throw new Error('Missing fixture');
    const revise = (version: number, amount: number) => apply(ledger, {
      type: 'reviseExpense', groupId: group.id, revision: group.revision, id: hotel.id, version,
      date: hotel.date, description: hotel.description, category: hotel.category, amount, payerId: hotel.payerId,
      method: 'equal', shares: hotel.shares.map(s => ({ memberId: s.memberId, amount: 0 })),
    }, crypto.randomUUID());

    const guest = { profile: 'Rahul', groups: [{ ...group, viewerId: 'goa-1' }], personal: [] };
    expect(() => apply(guest, { type: 'reviseExpense', groupId: group.id, revision: group.revision, id: hotel.id,
      version: hotel.version, date: hotel.date, description: hotel.description, category: hotel.category,
      amount: 320_000, payerId: hotel.payerId, method: 'equal',
      shares: hotel.shares.map(s => ({ memberId: s.memberId, amount: 0 })) }, crypto.randomUUID())).toThrow(/Only the person/);
    expect(() => revise(hotel.version + 1, 320_000)).toThrow(/latest version/);

    ledger = revise(hotel.version, 320_000);
    const revised = ledger.groups[0].entries.find(entry => entry.id === hotel.id);
    if (revised?.kind !== 'expense') throw new Error('Expected the revised expense');
    expect(revised.version).toBe(2);
    expect(revised.history?.map(r => [r.action, r.amount])).toEqual([['created', 300_000], ['revised', 320_000]]);
    expect(revised.history?.every(r => r.actorId === group.viewerId)).toBe(true);
    expect(spending(ledger.groups[0])).toBe(620_000);
    expect(positions(ledger.groups[0]).reduce((sum, member) => sum + member.net, 0)).toBe(0);

    ledger = apply(ledger, { type: 'voidExpense', groupId: group.id, revision: ledger.groups[0].revision,
      id: hotel.id, version: 2, reason: 'Wrong trip' }, crypto.randomUUID());
    const voided = ledger.groups[0].entries.find(entry => entry.id === hotel.id);
    if (voided?.kind !== 'expense') throw new Error('Expected the voided expense');
    expect(voided.voided?.reason).toBe('Wrong trip');
    expect(voided.history?.map(r => r.action)).toEqual(['created', 'revised', 'voided']);
    expect(spending(ledger.groups[0])).toBe(300_000);
    expect(positions(ledger.groups[0]).reduce((sum, member) => sum + member.net, 0)).toBe(0);
    expect(() => apply(ledger, { type: 'voidExpense', groupId: group.id, revision: ledger.groups[0].revision,
      id: hotel.id, version: 3, reason: 'Again' }, crypto.randomUUID())).toThrow(/already voided/);
    expect(() => apply(ledger, { type: 'reviseExpense', groupId: group.id, revision: ledger.groups[0].revision,
      id: hotel.id, version: 3, date: hotel.date, description: hotel.description, category: hotel.category,
      amount: 330_000, payerId: hotel.payerId, method: 'equal',
      shares: hotel.shares.map(s => ({ memberId: s.memberId, amount: 0 })) }, crypto.randomUUID())).toThrow(/already voided/);
  });

  it('keeps personal records private with versioned add, edit, settle and delete', () => {
    const ledger = preview();
    const added = apply(ledger, { type: 'addPersonal', direction: 'lent', person: 'Aman', amount: 50_000,
      reason: 'Netflix', category: 'Subscription', tag: 'Netflix', date: '2026-07-01', dueDate: '2026-07-15' }, 'personal-1');
    expect(added.personal).toHaveLength(1);
    expect(added.groups).toEqual(ledger.groups);
    const entry = added.personal[0];
    expect(entry).toMatchObject({ id: 'personal-1', direction: 'lent', person: 'Aman', amount: 50_000, version: 1, settledAt: null });

    const revised = apply(added, { type: 'revisePersonal', id: entry.id, version: 1, direction: 'lent', person: 'Aman',
      amount: 60_000, reason: 'Netflix + Prime', category: 'Subscription', tag: null, date: '2026-07-02', dueDate: null }, 'personal-2');
    expect(revised.personal[0]).toMatchObject({ amount: 60_000, reason: 'Netflix + Prime', tag: null, version: 2 });
    expect(() => apply(added, { type: 'settlePersonal', id: entry.id, version: 2, settled: true }, 'personal-3'))
      .toThrow(/latest version/);

    const settled = apply(revised, { type: 'settlePersonal', id: entry.id, version: 2, settled: true }, 'personal-4');
    expect(settled.personal[0].settledAt).toBeTruthy();
    const reopened = apply(settled, { type: 'settlePersonal', id: entry.id, version: 3, settled: false }, 'personal-5');
    expect(reopened.personal[0].settledAt).toBeNull();
    const deleted = apply(reopened, { type: 'deletePersonal', id: entry.id, version: 4 }, 'personal-6');
    expect(deleted.personal).toEqual([]);
    expect(deleted.groups).toEqual(ledger.groups);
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
