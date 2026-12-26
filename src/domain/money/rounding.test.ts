import { describe, expect, it } from 'vitest';
import { ledgerSchema, type Command, type Ledger } from '../../contracts/ledger';
import { apply } from '../apply';
import { positions, spending, suggestions } from './index';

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
    ['up', 10_000, [3200, 3400, 3400]],
    ['down', 10_000, [3400, 3300, 3300]],
    ['down', 10_050, [3450, 3300, 3300]],
    ['up', 9001, [2801, 3100, 3100]],
    ['down', 8999, [3199, 2900, 2900]],
    ['up', 9000, [3000, 3000, 3000]],
    ['down', 1, [1, 0, 0]],
  ] as const)('rounds %s for %i without changing spending or losing minor units', (rounding, amount, expected) => {
    const { group, entry } = post({ ...bill, amount, rounding });
    expect(entry.shares.map(part => part.amount)).toEqual(expected);
    expect(spending(group)).toBe(amount);
    expect(positions(group).reduce((sum, person) => sum + person.net, 0)).toBe(0);
    for (const payment of suggestions(group)) expect(payment.amount % 100).toBe(0);
  });

  it('uses the original weights rather than rounding an already rounded minor-unit allocation', () => {
    const { entry } = post({ ...bill, method: 'share', amount: 9001, rounding: 'up',
      shares: shares.map((part, i) => ({ ...part, weight: 1, amount: i === 0 ? 3001 : 3000 })) });
    expect(entry.shares.map(part => part.amount)).toEqual([2801, 3100, 3100]);
  });

  it('keeps the original participants when the excluded payer covers a shortfall, and refuses over-collection', () => {
    const others = shares.slice(1);
    const { entry } = post({ ...bill, amount: 1001, rounding: 'down', shares: others });
    expect(entry.shares).toEqual([{ ...others[0], amount: 500 }, { ...others[1], amount: 500 }, { memberId: payerId, amount: 1 }]);
    expect(entry.originalSplit?.shares).toEqual(others);
    expect(() => post({ ...bill, amount: 1001, rounding: 'up', shares: others })).toThrow(/exceed the bill/);
    expect(() => post({ ...bill, amount: 1, rounding: 'up' })).toThrow(/exceed the bill/);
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
    expect(positions(revised.group).map(person => person.net)).toEqual([3400, -3400, 0]);
  });

  it('rounds custom shares without changing paid amounts or accepting an invalid original split', () => {
    const payers = [{ memberId: payerId, amount: 5000 }, { memberId: members[1].id, amount: 5000 }];
    const custom = { ...bill, method: 'exact', payers, rounding: 'down',
      shares: shares.map((part, i) => ({ ...part, amount: [3000, 3050, 2950][i] })) } as const;
    const { entry } = post(custom);
    expect(entry.shares.map(part => part.amount)).toEqual([4100, 3000, 2900]);
    expect(entry.payers).toEqual(payers);
    expect(entry.originalSplit?.shares).toEqual(custom.shares);
    expect(() => post({ ...custom, amount: 8999 })).toThrow(/exceed the bill/);
  });
});
