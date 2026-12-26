import { describe, expect, it } from 'vitest';
import { ledgerSchema, type Command, type Ledger } from '../../contracts/ledger';
import { apply } from '../apply';
import { positions, roundingAdjustment, spending, suggestions } from './index';

const ledger = apply({ profile: 'A', groups: [], personal: [] }, {
  type: 'createGroup', name: 'Trip', theme: 'trip', names: ['B', 'C'],
}, 'trip');
const { members, viewerId: payerId } = ledger.groups[0];
const shares = members.map(member => ({ memberId: member.id, amount: 0 }));
const bill = {
  type: 'addExpense', groupId: 'trip', revision: 0, description: 'Cab', category: 'Travel',
  date: '2026-01-01', amount: 10_000, method: 'equal', payerId, shares,
} as const;

function post(command: Command, before: Ledger = ledger) {
  const result = ledgerSchema.parse(apply(before, command, 'expense'));
  const entry = result.groups[0].entries[0];
  if (entry.kind !== 'expense') throw new Error('Expected an expense');
  return { result, entry, group: result.groups[0] };
}

describe('whole-unit expense splits', () => {
  it.each([
    ['up', 247_875, 82_700, 225],
    ['down', 247_875, 82_600, -75],
    ['up', 10_000, 3400, 200],
    ['down', 10_050, 3300, -150],
    ['up', 9001, 3100, 299],
    ['down', 8999, 2900, -299],
    ['up', 9000, 3000, 0],
    ['down', 1, 0, -1],
    ['up', 1, 100, 299],
  ] as const)('rounds every share %s on a %i bill', (rounding, amount, expected, adjustment) => {
    const { group, entry } = post({ ...bill, amount, rounding });
    expect(entry.shares.map(part => part.amount)).toEqual([expected, expected, expected]);
    expect(roundingAdjustment(entry)).toBe(adjustment);
    expect(spending(group)).toBe(amount);
    expect(positions(group).map(person => person.net)).toEqual(expected ? [2 * expected, -expected, -expected] : [0, 0, 0]);
    expect(suggestions(group).map(payment => payment.amount)).toEqual(expected ? [expected, expected] : []);
  });

  it('uses the original weights rather than rounding an already rounded minor-unit allocation', () => {
    const { entry } = post({ ...bill, method: 'share', amount: 9001, rounding: 'up',
      shares: shares.map((part, i) => ({ ...part, weight: 1, amount: i === 0 ? 3001 : 3000 })) });
    expect(entry.shares.map(part => part.amount)).toEqual([3100, 3100, 3100]);
  });

  it.each([['down', 500, -1], ['up', 600, 199]] as const)(
    'does not add the excluded payer as a participant when rounding %s',
    (rounding, rounded, adjustment) => {
      const others = shares.slice(1);
      const { group, entry } = post({ ...bill, amount: 1001, rounding, shares: others });
      expect(entry.shares).toEqual(others.map(part => ({ ...part, amount: rounded })));
      expect(entry.originalSplit?.shares).toEqual(others);
      expect(roundingAdjustment(entry)).toBe(adjustment);
      expect(positions(group).map(person => person.net)).toEqual([2 * rounded, -rounded, -rounded]);
    },
  );

  it('accepts rounding the largest supported bill to the next whole unit', () => {
    const { entry } = post({ ...bill, amount: 99_999_999_999, rounding: 'up', shares: shares.slice(0, 1) });
    expect(entry.shares[0].amount).toBe(100_000_000_000);
    expect(roundingAdjustment(entry)).toBe(1);
  });

  it('leaves legacy rounded expense balances unchanged', () => {
    const { group, entry } = post({ ...bill, rounding: 'up' });
    const legacy = { ...entry, shares: entry.shares.map(part => part.memberId === payerId ? { ...part, amount: 3200 } : part) };
    expect(roundingAdjustment(legacy)).toBe(0);
    expect(positions({ ...group, entries: [legacy] }).map(person => person.net)).toEqual([6800, -3400, -3400]);
  });

  it('includes one-off people and records the final shares and rounding selection in history', () => {
    const split = { ...bill, shares: shares.slice(0, 2), guests: [{ id: 'guest', name: 'Guest', amount: 0 }] };
    const { result, entry } = post({ ...split, rounding: 'down' });
    expect(entry.guests?.[0].amount).toBe(3300);
    const paid = post({ type: 'setGuestPaid', groupId: 'trip', revision: 1, id: entry.id, version: 1,
      guestId: 'guest', paid: true }, result);
    const revised = post({ ...split, type: 'reviseExpense', id: entry.id, revision: 2, version: 2, rounding: 'up' }, paid.result);
    expect(revised.entry.guests?.[0]).toMatchObject({ amount: 3400, paidAt: null });
    expect(revised.entry.history?.map(item => item.rounding)).toEqual(['down', 'up']);
    expect(revised.entry.history?.map(roundingAdjustment)).toEqual([-100, 200]);
    expect(positions(revised.group).map(person => person.net)).toEqual([3400, -3400, 0]);
  });

  it('rounds custom shares without changing paid amounts or accepting an invalid original split', () => {
    const payers = [{ memberId: payerId, amount: 5000 }, { memberId: members[1].id, amount: 5000 }];
    const custom = { ...bill, method: 'exact', payers, rounding: 'down',
      shares: shares.map((part, i) => ({ ...part, amount: [3000, 3050, 2950][i] })) } as const;
    const { entry } = post(custom);
    expect(entry.shares.map(part => part.amount)).toEqual([4000, 3000, 2900]);
    expect(roundingAdjustment(entry)).toBe(-100);
    expect(entry.payers).toEqual(payers);
    expect(entry.originalSplit?.shares).toEqual(custom.shares);
    expect(() => post({ ...custom, amount: 8999 })).toThrow(/exceed the bill/);
  });
});
