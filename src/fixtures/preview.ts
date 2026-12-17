import type { Expense, Group, Ledger } from '../contracts/ledger';
import { splitEqual } from '../domain/money';
import { localDate } from '../domain/dates';

type Bill = [title: string, category: Expense['category'], rupees: number, payer: number, daysAgo: number];

function sample(id: string, name: string, theme: Group['theme'], people: string[], bills: Bill[]): Group {
  const members = ['Satyam', ...people].map((name, i) => ({ name, id: `${id}-${i}` }));
  const entries = bills.map(([description, category, rupees, payer, days], i): Expense => {
    const when = new Date();
    when.setDate(when.getDate() - days);
    when.setMinutes(when.getMinutes() - i);
    return {
      id: `${id}-bill-${i}`, kind: 'expense', description, category, amount: rupees * 100,
      payerId: members[payer].id, creatorId: members[0].id, method: 'equal', version: 1,
      date: localDate(when), createdAt: when.toISOString(),
      shares: splitEqual(rupees * 100, members.map(m => m.id)),
    };
  });
  return { id, name, theme, currency: 'INR', sample: true, members, viewerId: members[0].id, ownerId: members[0].id, entries, revision: entries.length };
}

export function preview(): Ledger {
  return {
    profile: 'Satyam',
    personal: [],
    groups: [
      sample('goa', 'Goa getaway', 'trip', ['Rahul', 'Priya'], [
        ['Airport cab', 'Travel', 1500, 2, 1], ['Beachside lunch', 'Food', 1500, 1, 2], ['Hotel stay', 'Stay', 3000, 0, 3],
      ]),
      sample('flat', 'Flat 302', 'home', ['Nisha', 'Aman'], [
        ['Weekly groceries', 'Groceries', 1320, 1, 0], ['Wi-Fi bill', 'Bills', 990, 2, 2],
      ]),
      sample('friends', 'Dinner club', 'food', ['Aditi', 'Dev', 'Nisha'], [
        ['Pizza night', 'Food', 1800, 0, 1],
      ]),
    ],
  };
}
