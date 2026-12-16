import type { Entry, Group, Member, Payment, Share } from '../../contracts/ledger';
import { amount } from '../../contracts/ledger';

const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
export const money = (paise: number) => currency.format(paise / 100);

export function parseMoney(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1] + (match[2] ?? '').padEnd(2, '0'));
  return amount.safeParse(value).success ? value : null;
}

export function splitEqual(total: number, ids: string[]): Share[] {
  if (!ids.length || new Set(ids).size !== ids.length || !amount.safeParse(total).success) {
    throw new Error('Choose a valid amount and at least one person.');
  }
  const base = Math.floor(total / ids.length);
  const remainder = total % ids.length;
  return [...ids].sort().map((memberId, i) => ({ memberId, amount: base + Number(i < remainder) }));
}

export function checkShares(total: number, shares: Share[], members: Member[]) {
  if (!shares.length || new Set(shares.map(s => s.memberId)).size !== shares.length ||
      shares.some(s => !Number.isSafeInteger(s.amount) || s.amount < 0 || !members.some(m => m.id === s.memberId))) {
    throw new Error('Check the participants and their shares.');
  }
  if (shares.reduce((sum, s) => sum + s.amount, 0) !== total) throw new Error('Shares must add up to the bill.');
}

export function change(entry: Entry, id: string) {
  if (entry.kind === 'payment') return entry.from === id ? entry.amount : entry.to === id ? -entry.amount : 0;
  return (entry.payerId === id ? entry.amount : 0) - (entry.shares.find(s => s.memberId === id)?.amount ?? 0);
}

export function positions(group: Group) {
  return group.members.map(member => ({
    ...member,
    net: group.entries.reduce((sum, entry) => sum + change(entry, member.id), 0),
  }));
}

export function suggestions(group: Group): Payment[] {
  const balances = positions(group);
  const result: Payment[] = [];
  while (balances.length > 1) {
    balances.sort((a, b) => a.net - b.net || a.id.localeCompare(b.id));
    const debtor = balances[0];
    const creditor = balances[balances.length - 1];
    if (debtor.net >= 0 || creditor.net <= 0) break;
    const transfer = Math.min(-debtor.net, creditor.net);
    result.push({ from: debtor.id, to: creditor.id, amount: transfer });
    debtor.net += transfer;
    creditor.net -= transfer;
  }
  return result;
}

export const spending = (group: Group) => group.entries.reduce((sum, e) => e.kind === 'expense' ? sum + e.amount : sum, 0);
export const myBalance = (group: Group) => group.entries.reduce((sum, entry) => sum + change(entry, group.viewerId), 0);
