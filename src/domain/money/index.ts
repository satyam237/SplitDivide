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

export function expenseGuests(group: Group): Member[] {
  const guests: Member[] = [];
  // Oldest first so adding another expense never renumbers existing guests.
  for (let i = group.entries.length - 1; i >= 0; i--) {
    const entry = group.entries[i];
    if (entry.kind !== 'expense') continue;
    for (const { memberId, guestName } of entry.shares) {
      if (guestName === undefined) continue;
      const label = `Guest ${guests.length + 1}`;
      const name = guestName ? `${guestName} (${label})` : label;
      guests.push({ id: memberId, name: `${name} · ${entry.description}` });
    }
  }
  return guests;
}

export function paymentParts(payment: Payment) {
  return payment.allocations ?? [{ memberId: payment.from, amount: payment.amount }];
}

// Post each amount once. Sending cash on behalf of someone doesn't create a loan.
function post(entry: Entry, adjust: (id: string, delta: number) => void) {
  if (entry.kind === 'payment') {
    adjust(entry.to, -entry.amount);
    for (const part of paymentParts(entry)) adjust(part.memberId, part.amount);
  } else {
    adjust(entry.payerId, entry.amount);
    for (const share of entry.shares) adjust(share.memberId, -share.amount);
  }
}

export function change(entry: Entry, id: string) {
  let net = 0;
  post(entry, (person, delta) => { if (person === id) net += delta; });
  return net;
}

export function positions(group: Group) {
  const nets = new Map<string, number>();
  const adjust = (id: string, delta: number) => nets.set(id, (nets.get(id) ?? 0) + delta);
  for (const entry of group.entries) post(entry, adjust);
  return [...group.members, ...expenseGuests(group)].map(member => ({ ...member, net: nets.get(member.id) ?? 0 }));
}

export function checkPayment(group: Group, payment: Payment) {
  const { from, to } = payment;
  const balances = new Map(positions(group).map(m => [m.id, m.net]));
  const parts = paymentParts(payment);
  if (from === to || ![from, to].includes(group.viewerId) || !balances.has(from) ||
      !amount.safeParse(payment.amount).success || payment.amount > (balances.get(to) ?? 0) ||
      parts.some(p => !amount.safeParse(p.amount).success || p.amount > -(balances.get(p.memberId) ?? 0))) {
    throw new Error('Check the payment direction and outstanding balances.');
  }
  if (new Set(parts.map(p => p.memberId)).size !== parts.length ||
      parts.reduce((sum, p) => sum + p.amount, 0) !== payment.amount) {
    throw new Error('Use one amount per person. The amounts must add up to the payment.');
  }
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
