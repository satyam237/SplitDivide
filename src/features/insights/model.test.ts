import { describe, expect, it } from 'vitest';
import type { Expense, PersonalEntry } from '../../contracts/ledger';
import { preview } from '../../fixtures/preview';
import { emptyFilters, filterActivity, filterPersonal, spendingByMonth } from './model';

const record: PersonalEntry = {
  id: 'p1', version: 1, direction: 'spent', amount: 2755, reason: 'Green tea',
  category: 'Food', tag: 'Cafe', date: '2026-01-02', createdAt: '2026-01-02T09:00:00.000Z',
};

describe('monthly spending', () => {
  it('counts current shares in paise once, ignores guests, voids, repayments and loans, and crosses years', () => {
    const group = preview().groups[0];
    const bill = group.entries[0] as Expense;
    group.entries = [
      { ...bill, date: '2026-01-01', category: 'Food', amount: 8200, shares: [
        { memberId: group.viewerId, amount: 2701 }, { memberId: group.members[1].id, amount: 3399 },
      ], guests: [{ id: 'guest', name: 'Guest', amount: 2100 }] },
      { ...bill, id: 'old', date: '2025-12-31' },
      { ...bill, id: 'void', date: '2026-01-02', voided: { at: bill.createdAt, by: bill.creatorId, reason: 'Duplicate' } },
      { ...bill, id: 'other', date: '2026-01-02', shares: [{ memberId: group.members[1].id, amount: bill.amount }] },
      { id: 'pay', date: '2026-01-02', kind: 'payment', version: 1, amount: 200,
        from: group.viewerId, to: group.members[1].id, creatorId: group.viewerId, createdAt: bill.createdAt },
    ];
    const months = spendingByMonth([group], [
      record, { ...record, direction: 'lent', person: 'Aman' }, { ...record, direction: 'owed', person: 'Rahul' },
    ], '2026-01');
    expect(months).toHaveLength(6);
    expect(months[0]).toMatchObject({ month: '2025-08', total: 0 });
    expect(months[4]).toMatchObject({ month: '2025-12', total: 50_000 });
    expect(months[5]).toEqual({ month: '2026-01', personal: 2755, shared: 2701, total: 5456, categories: { Food: 5456 } });
  });

  it('includes personal-only spending and combines both bill categories', () => {
    expect(spendingByMonth([], [{ ...record, category: 'Bill' }], '2026-01').at(-1))
      .toMatchObject({ total: 2755, categories: { Bills: 2755 } });
  });
});

describe('ledger search', () => {
  it('combines text, participant, group, category and inclusive dates without changing the ledger', () => {
    const groups = preview().groups;
    const date = groups[0].entries[0].date;
    const filters = { ...emptyFilters, query: '  AIRPORT ', person: 'Rahul', group: 'goa', category: 'Travel', from: date, to: date };
    expect(filterActivity(groups, filters)[0].entries.map(entry => entry.id)).toEqual(['goa-bill-0']);
    expect(filterActivity(groups, { ...filters, person: 'Nisha' })).toEqual([]);
    expect(filterActivity(groups, { ...filters, group: 'flat' })).toEqual([]);
    expect(filterActivity(groups, { ...filters, category: 'Stay' })).toEqual([]);
    expect(groups[0].entries).toHaveLength(3);
  });

  it('searches payment participants and one-off guests', () => {
    const group = preview().groups[0];
    const bill = group.entries[0] as Expense;
    group.entries = [
      { ...bill, guests: [{ id: 'guest', name: 'Lee', amount: 100 }] },
      { id: 'pay', date: bill.date, kind: 'payment', version: 1, amount: 200,
        from: group.viewerId, to: group.members[1].id, creatorId: group.viewerId, createdAt: bill.createdAt },
    ];
    expect(filterActivity([group], { ...emptyFilters, query: 'lee' })[0].entries).toEqual([group.entries[0]]);
    expect(filterActivity([group], { ...emptyFilters, category: 'Payment', person: 'Rahul' })[0].entries)
      .toEqual([group.entries[1]]);
  });

  it('finds private records by tag, person, category and date', () => {
    const loan = { ...record, direction: 'lent' as const, person: 'Dev', category: 'Loan' as const, tag: 'Expenses' };
    expect(filterPersonal([record, loan], { ...emptyFilters, query: 'caFe' })).toEqual([record]);
    expect(filterPersonal([record, loan], { ...emptyFilters, person: 'Dev', category: 'Loan' })).toEqual([loan]);
    expect(filterPersonal([record, loan], { ...emptyFilters, to: '2026-01-01' })).toEqual([]);
  });
});
