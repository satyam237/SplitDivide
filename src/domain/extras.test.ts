import { describe, expect, it } from 'vitest';
import { apply } from './apply';
import { parseNaturalExpense } from './natural';
import { parseReceipt } from './receipt';
import { activityCsv, personalCsv } from './csv';
import { activeMembers, change, money, positions, splitWeighted } from './money';
import type { Command, Expense, Ledger, PersonalEntry } from '../contracts/ledger';

const empty: Ledger = { profile: 'Satyam', groups: [], personal: [] };

function seeded() {
  const created = apply(empty, { type: 'createGroup', name: 'Trip', theme: 'trip', currency: 'USD', names: ['Rahul', 'Priya', 'Dev'] }, 'trip');
  return created;
}

describe('split methods and multiple currencies', () => {
  it('conserves every minor unit for weighted percentages and shares', () => {
    const percent = splitWeighted(1000, [
      { memberId: 'a', weight: 3333 }, { memberId: 'b', weight: 3333 }, { memberId: 'c', weight: 3334 },
    ]);
    expect(percent.reduce((sum, part) => sum + part.amount, 0)).toBe(1000);
    expect(percent.map(part => part.amount)).toEqual([333, 333, 334]);
    const shares = splitWeighted(1000, [
      { memberId: 'b', weight: 2 }, { memberId: 'a', weight: 1 }, { memberId: 'c', weight: 1 },
    ]);
    expect(shares).toEqual([
      { memberId: 'a', amount: 250 }, { memberId: 'b', amount: 500 }, { memberId: 'c', amount: 250 },
    ]);
    expect(() => splitWeighted(1000, [{ memberId: 'a', weight: 0 }])).toThrow();
    expect(money(12345, 'USD')).toContain('123.45');
  });

  it('supports multiple payers, percent splits, receipt items and member archiving', () => {
    let ledger = seeded();
    const group = ledger.groups[0];
    expect(group.currency).toBe('USD');
    const [a, b, c, d] = group.members;
    const command: Command = {
      type: 'addExpense', groupId: group.id, revision: group.revision, date: '2026-01-01',
      description: 'Dinner', category: 'Food', amount: 90_000, payerId: a.id,
      payers: [{ memberId: a.id, amount: 30_000 }, { memberId: b.id, amount: 60_000 }],
      method: 'percent', shares: [{ memberId: a.id, amount: 30_000 }, { memberId: b.id, amount: 30_000 },
        { memberId: c.id, amount: 30_000 }, { memberId: d.id, amount: 0 }],
      items: [{ name: 'Pasta', amount: 30_000, memberIds: [a.id, b.id, c.id, d.id] }],
    };
    ledger = apply(ledger, command, 'bill');
    const expense = ledger.groups[0].entries[0] as Expense;
    expect(expense.method).toBe('percent');
    expect(expense.payers).toHaveLength(2);
    expect(expense.items?.[0].name).toBe('Pasta');
    expect(positions(ledger.groups[0]).map(member => member.net)).toEqual([0, 30_000, -30_000, 0]);
    expect(change(expense, b.id)).toBe(30_000);
    const invalid = (): Ledger => apply(ledger, { ...command, revision: ledger.groups[0].revision,
      payers: [{ memberId: a.id, amount: 10_000 }] }, 'bad');
    expect(invalid).toThrow();

    // Dev has a zero balance, so he can be archived while his historical name remains.
    ledger = apply(ledger, { type: 'removeMember', groupId: group.id, revision: ledger.groups[0].revision, memberId: d.id }, 'remove');
    expect(activeMembers(ledger.groups[0]).map(member => member.id)).toEqual([a.id, b.id, c.id]);
    expect(ledger.groups[0].members.find(member => member.id === d.id)?.removedAt).toBeTruthy();
    const blocked = (): Ledger => apply(ledger, { type: 'removeMember', groupId: group.id,
      revision: ledger.groups[0].revision, memberId: b.id }, 'blocked');
    expect(blocked).toThrow(/Settle/);
  });
});

describe('natural language drafts, receipt items and CSV', () => {
  it('parses sentence drafts without saving anything', () => {
    expect(parseNaturalExpense('Rahul paid ₹900 for lunch, split with Priya')).toEqual({
      amount: 90_000, description: 'lunch', payerName: 'Rahul',
      participants: ['Priya'], includesEveryone: false,
    });
    expect(parseNaturalExpense('Satyam paid 1200 for cab split equally with everyone')).toMatchObject({
      amount: 120_000, description: 'cab', payerName: 'Satyam', includesEveryone: true,
    });
    expect(parseNaturalExpense('lunch with Priya').amount).toBeNull();
    expect(parseNaturalExpense('Rahul paid ₹940 for coffee, split with Me 50%, Him 25%, Ayan 10% and Harsh 15%')).toEqual({
      amount: 94_000, description: 'coffee', payerName: 'Rahul',
      participants: ['Me', 'Him', 'Ayan', 'Harsh'], percentages: [50, 25, 10, 15], includesEveryone: false,
    });
    expect(parseNaturalExpense('Rahul paid 940 for coffee, to be split equally among Me, Him, Ayan and Harsh!'))
      .toMatchObject({ amount: 94_000, description: 'coffee', participants: ['Me', 'Him', 'Ayan', 'Harsh'] });
  });

  it('extracts labelled receipt totals and item lines separately', () => {
    const result = parseReceipt('Cafe North\nPaneer Tikka 350.00\n2 x Naan 80.00\nSubtotal 430.00\nGST 21.50\nGRAND TOTAL ₹451.50');
    expect(result).toMatchObject({ description: 'Cafe North', amount: 45_150 });
    expect(result.items).toEqual([{ name: 'Paneer Tikka', amount: 35_000 }, { name: 'Naan', amount: 8_000 }]);
    expect(parseReceipt('Total 15.989').items).toEqual([]);
  });

  it('escapes CSV cells and neutralizes spreadsheet formulas', () => {
    const ledger = seeded();
    const group = ledger.groups[0];
    const [a, b] = group.members;
    const next = apply({ ...ledger, groups: [{ ...group, entries: [{
      id: 'e1', kind: 'expense', version: 1, creatorId: a.id, createdAt: '2026-01-01T00:00:00.000Z',
      date: '2026-01-01', description: '=SUM(A1), "x"', category: 'Food', amount: 1000, payerId: a.id,
      method: 'equal', shares: [{ memberId: a.id, amount: 500 }, { memberId: b.id, amount: 500 }], voided: null,
    }] }] }, { type: 'rename', name: 'Satyam' }, 'noop');
    const csv = activityCsv(next.groups);
    expect(csv).toContain('"\'=SUM(A1), ""x"""');
    const personal: PersonalEntry = { id: 'p1', version: 1, createdAt: '2026-01-01T00:00:00.000Z',
      direction: 'spent', person: null, amount: 100, reason: '+tea', category: 'Food', tag: null, date: '2026-01-01', dueDate: null };
    expect(personalCsv([personal])).toContain("'+tea");
  });
});
