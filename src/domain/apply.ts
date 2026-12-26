import type { Command, Entry, Group, Ledger } from '../contracts/ledger';
import { checkPayment, checkShares, splitEqual } from './money';
import { localDate } from './dates';
import { reviseExpense } from './expense-edits';

function updateGroup(group: Group, command: Extract<Command, { groupId: string }>, id: string): Group {
  if (command.revision !== group.revision) throw new Error('This group changed. Review the new balances and try again.');
  const updated = { ...group, sample: false, revision: group.revision + 1 };
  if (command.type === 'addMember') {
    if (group.members.length >= 50) throw new Error('This group already has 50 people.');
    return { ...updated, members: [...group.members, { id, name: command.name }] };
  }
  const base = { id, creatorId: group.viewerId, createdAt: new Date().toISOString(), version: 1 };
  let entry: Entry;
  if (command.type === 'addExpense' || command.type === 'editExpense') {
    const { description, amount, category, payerId, method, date } = command;
    if (!group.members.some(m => m.id === payerId)) throw new Error('Choose a payer in this group.');
    const guests = new Map<string, string>();
    for (const { memberId, guestName } of command.shares) {
      if (guestName === undefined) continue;
      if (!/^guest-\d{1,2}$/.test(memberId)) throw new Error('Add a new guest for this expense.');
      guests.set(memberId, guestName);
    }
    const split = method === 'equal' ? splitEqual(amount, command.shares.map(s => s.memberId)) : command.shares;
    checkShares(amount, split, [...group.members, ...Array.from(guests, ([id, name]) => ({ id, name }))]);
    // Keep the guest's identity across edits, but not on repeated bills.
    const expenseId = command.type === 'editExpense' ? command.expenseId : id;
    const shares = split.map(s => guests.has(s.memberId)
      ? { ...s, memberId: `${s.memberId}-${expenseId}`, guestName: guests.get(s.memberId) } : s);
    const fields = { description, amount, category, payerId, shares, method, date };
    if (command.type === 'editExpense') {
      const original = group.entries.find(e => e.id === command.expenseId);
      if (original?.kind !== 'expense') throw new Error('Expense not found.');
      if (original.version !== command.version) throw new Error('This expense changed. Reopen it to review the latest split.');
      const revised = reviseExpense(group, original, fields, base.createdAt);
      return { ...updated, entries: group.entries.map(e => e === original ? revised : e) };
    }
    entry = { ...base, kind: 'expense', ...fields };
  } else {
    checkPayment(group, command);
    const { from, to, amount, allocations } = command;
    entry = { ...base, kind: 'payment', from, to, amount, allocations, date: localDate() };
  }
  return { ...updated, entries: [entry, ...group.entries] };
}

/** Apply a validated command to an authorized snapshot. Never mutate the caller's state. */
export function apply(ledger: Ledger, command: Command, operationId: string): Ledger {
  const { profile, groups } = ledger;
  switch (command.type) {
    case 'createGroup': {
      const members = [profile, ...command.names].map((name, i) => ({ id: `${operationId}-${i}`, name }));
      const group: Group = {
        id: operationId, name: command.name, theme: command.theme, currency: 'INR', sample: false,
        viewerId: members[0].id, members, entries: [], revision: 0,
      };
      return { profile, groups: [group, ...groups] };
    }
    case 'rename':
      return { profile: command.name, groups: groups.map(group => ({ ...group,
        members: group.members.map(m => m.id === group.viewerId ? { ...m, name: command.name } : m),
      })) };
    case 'removeSamples':
      return { profile, groups: groups.filter(g => !g.sample) };
    default:
      if (!groups.some(g => g.id === command.groupId)) throw new Error('Group not found.');
      return { profile, groups: groups.map(g => g.id === command.groupId ? updateGroup(g, command, operationId) : g) };
  }
}
