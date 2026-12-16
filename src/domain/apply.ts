import type { Command, Entry, Group, Ledger } from '../contracts/ledger';
import { checkShares, positions, splitEqual } from './money';
import { localDate } from './dates';

function addToGroup(group: Group, command: Extract<Command, { groupId: string }>, id: string): Group {
  if (command.revision !== group.revision) throw new Error('This group changed. Review the new balances and try again.');
  const updated = { ...group, sample: false, revision: group.revision + 1 };
  if (command.type === 'addMember') {
    if (group.members.length >= 50) throw new Error('This group already has 50 people.');
    return { ...updated, members: [...group.members, { id, name: command.name }] };
  }
  const base = { id, creatorId: group.viewerId, createdAt: new Date().toISOString(), version: 1 };
  let entry: Entry;
  if (command.type === 'addExpense') {
    const { description, amount, category, payerId, method, date } = command;
    if (!group.members.some(m => m.id === payerId)) throw new Error('Choose a payer in this group.');
    const shares = method === 'equal' ? splitEqual(amount, command.shares.map(s => s.memberId)) : command.shares;
    checkShares(amount, shares, group.members);
    entry = { ...base, kind: 'expense', description, amount, category, payerId, shares, method, date };
  } else {
    const { from, to, amount } = command;
    const balances = positions(group);
    const sender = balances.find(m => m.id === from);
    const receiver = balances.find(m => m.id === to);
    if (from === to || ![from, to].includes(group.viewerId) || !sender || !receiver ||
        amount > Math.min(-sender.net, receiver.net)) throw new Error('Check the payment direction and outstanding balances.');
    entry = { ...base, kind: 'payment', from, to, amount, date: localDate() };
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
      return { profile, groups: groups.map(g => g.id === command.groupId ? addToGroup(g, command, operationId) : g) };
  }
}
