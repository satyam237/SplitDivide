import type { Entry, Expense, Group, Guest, Member, Payment, RoundingMode, SettlementMode, Share } from '../../contracts/ledger';
import { amount } from '../../contracts/ledger';

const formatters = new Map<string, Intl.NumberFormat>();
export const currencySymbol = (currency = 'INR') =>
  new Intl.NumberFormat('en', { style: 'currency', currency }).formatToParts(0)
    .find(part => part.type === 'currency')?.value ?? currency;

export const money = (paise: number, currency = 'INR') => {
  let format = formatters.get(currency);
  if (!format) {
    format = new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: 2,
    });
    formatters.set(currency, format);
  }
  return format.format(paise / 100);
};

export const activeMembers = (group: Group) => group.members.filter(member => !member.removedAt);

export function expensePayers(entry: Entry): Share[] {
  if (entry.kind !== 'expense') return [];
  return entry.payers?.length ? entry.payers : [{ memberId: entry.payerId, amount: entry.amount }];
}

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

/** Split by integer weights (basis points for percentages or share units) with stable largest-remainder rounding. */
export function splitWeighted(total: number, parts: { memberId: string; weight: number }[]): Share[] {
  if (!parts.length || new Set(parts.map(part => part.memberId)).size !== parts.length ||
      !amount.safeParse(total).success || parts.some(part => !Number.isSafeInteger(part.weight) || part.weight < 0) ||
      parts.reduce((sum, part) => sum + part.weight, 0) <= 0) {
    throw new Error('Check the split percentages or shares.');
  }
  const sum = parts.reduce((value, part) => value + BigInt(part.weight), 0n);
  const totalBig = BigInt(total);
  const allocated = [...parts].sort((a, b) => a.memberId.localeCompare(b.memberId)).map(part => {
    const numerator = totalBig * BigInt(part.weight);
    return { memberId: part.memberId, amount: Number(numerator / sum), remainder: numerator % sum };
  });
  let left = total - allocated.reduce((value, part) => value + part.amount, 0);
  const priority = [...allocated].sort((a, b) =>
    (a.remainder === b.remainder ? a.memberId.localeCompare(b.memberId) : a.remainder > b.remainder ? -1 : 1));
  for (const part of priority) {
    if (left <= 0) break;
    part.amount += 1;
    left -= 1;
  }
  return allocated.map(({ memberId, amount: value }) => ({ memberId, amount: value }));
}

export function checkShares(total: number, shares: Share[], members: Member[]) {
  if (!shares.length || new Set(shares.map(s => s.memberId)).size !== shares.length ||
      shares.some(s => !Number.isSafeInteger(s.amount) || s.amount < 0 || !members.some(m => m.id === s.memberId))) {
    throw new Error('Check the participants and their shares.');
  }
  if (shares.reduce((sum, s) => sum + s.amount, 0) > total) throw new Error('Shares can’t exceed the bill.');
}

/** An exact split may be below the bill total. The payer then carries the rest as their own share. */
export function allocateRemainder(total: number, shares: Share[], payerId: string): Share[] {
  const allocated = shares.reduce((sum, s) => sum + s.amount, 0);
  if (allocated >= total) return shares;
  const remainder = total - allocated;
  return shares.some(s => s.memberId === payerId)
    ? shares.map(s => s.memberId === payerId ? { ...s, amount: s.amount + remainder } : s)
    : [...shares, { memberId: payerId, amount: remainder }];
}

/** Round every participant's share independently, including the payer if they are in the split. */
export function roundSplit({ amount: total, method, shares, guests, rounding }: {
  amount: number; method: Expense['method']; shares: Share[]; guests: Guest[];
  rounding: Exclude<RoundingMode, 'none'>;
}) {
  // Round the exact ratio once: a share of 30.003 must round up to 31 even
  // when the minor-unit allocation happened to give that person exactly 30.
  function units(value: number, weight = 1, sum = 1) {
    const numerator = BigInt(value) * BigInt(weight);
    const divisor = BigInt(sum) * 100n;
    const bias = rounding === 'up' ? divisor - 1n : 0n;
    return Number((numerator + bias) / divisor) * 100;
  }
  const count = shares.length + guests.length;
  const weighted = (method === 'percent' || method === 'share') && shares.every(part => part.weight !== undefined);
  const weights = weighted ? shares.reduce((sum, part) => sum + (part.weight ?? 0), 0) : 0;
  const base = total - guests.reduce((sum, guest) => sum + guest.amount, 0);
  const rounded = (value: number, weight?: number) => {
    if (method === 'equal') return units(total, 1, count);
    if (weights && weight !== undefined) return units(base, weight, weights);
    return units(value);
  };
  return {
    shares: shares.map(part => ({ memberId: part.memberId, amount: rounded(part.amount, part.weight) })),
    guests: guests.map(guest => ({ ...guest, amount: rounded(guest.amount) })),
  };
}

/** Reconcile the rounded split with the actual bill in the primary payer's balance,
 * without changing their share or recording a payment that didn't happen.
 * Legacy rounded splits already add up to the bill, so their adjustment is zero. */
export function roundingAdjustment({ amount: total, rounding, shares, guests }: Pick<Expense, 'amount' | 'rounding' | 'shares' | 'guests'>) {
  if (!rounding || rounding === 'none') return 0;
  return shares.reduce((sum, part) => sum + part.amount, 0)
    + (guests ?? []).reduce((sum, person) => sum + person.amount, 0) - total;
}

export function change(entry: Entry, id: string) {
  if (entry.voided) return 0;
  if (entry.kind === 'payment') return entry.from === id ? entry.amount : entry.to === id ? -entry.amount : 0;
  const primary = entry.payerId === id;
  const fronted = primary ? (entry.guests ?? []).reduce((sum, person) => sum + person.amount, 0) : 0;
  const paid = expensePayers(entry).reduce((sum, part) => sum + (part.memberId === id ? part.amount : 0), 0);
  return paid - (entry.shares.find(s => s.memberId === id)?.amount ?? 0) - fronted
    + (primary ? roundingAdjustment(entry) : 0);
}

export function positions(group: Group) {
  return activeMembers(group).map(member => ({
    ...member,
    net: group.entries.reduce((sum, entry) => sum + change(entry, member.id), 0),
  }));
}

/** A leader can owe nothing personally and still have both collections and payouts. */
export function leaderPlan(group: Group) {
  const balances = positions(group);
  const leader = balances.find(member => member.id === group.ownerId);
  if (!leader || (group.settlement && group.settlement.creatorId !== leader.id)) {
    throw new Error('The group leader could not be verified.');
  }
  const transfers: Payment[] = [];
  let collect = 0;
  let distribute = 0;
  for (const member of balances) {
    if (member.id === leader.id || !member.net) continue;
    if (member.net < 0) {
      transfers.push({ from: member.id, to: leader.id, amount: -member.net });
      collect -= member.net;
    } else {
      transfers.push({ from: leader.id, to: member.id, amount: member.net });
      distribute += member.net;
    }
  }
  // Prior routes are already reflected in the nets. Count only live payments on
  // this route for progress, without mistaking money in transit for personal debt.
  const progress = new Map<string, { paid: number; received: number }>();
  let own = leader.net;
  if (group.settlement?.mode === 'leader') {
    for (const entry of group.entries) {
      if (entry.kind !== 'payment' || entry.voided || entry.settlementId !== group.settlement.id) continue;
      const incoming = entry.to === leader.id;
      const other = incoming ? entry.from : entry.to;
      const totals = progress.get(other) ?? { paid: 0, received: 0 };
      if (incoming) totals.paid += entry.amount;
      else totals.received += entry.amount;
      progress.set(other, totals);
      own += incoming ? entry.amount : -entry.amount;
    }
  }
  return { leader, collect, distribute, own, progress, transfers };
}

type Position = { id: string; net: number };

/** Same route rules for today's positions and a historical balance snapshot. */
export function transferLimit(group: Group, sender: Position, receiver: Position) {
  if (sender.id === receiver.id) return 0;
  if (group.settlement?.mode === 'leader') {
    if (group.settlement.creatorId !== group.ownerId) return 0;
    if (sender.id === group.ownerId) return Math.max(0, receiver.net);
    if (receiver.id === group.ownerId) return Math.max(0, -sender.net);
    return 0;
  }
  return Math.max(0, Math.min(-sender.net, receiver.net));
}

export function paymentLimit(group: Group, from: string, to: string) {
  const balances = positions(group);
  const sender = balances.find(m => m.id === from);
  const receiver = balances.find(m => m.id === to);
  return sender && receiver ? transferLimit(group, sender, receiver) : 0;
}

export function suggestions(group: Group, mode: SettlementMode = group.settlement?.mode ?? 'direct'): Payment[] {
  if (mode === 'leader') return leaderPlan(group).transfers;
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

export const spending = (group: Group) => group.entries.reduce((sum, e) => e.kind === 'expense' && !e.voided ? sum + e.amount : sum, 0);
export const myBalance = (group: Group) => group.entries.reduce((sum, entry) => sum + change(entry, group.viewerId), 0);
