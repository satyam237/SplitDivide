import type { Currency, Group } from '../contracts/ledger';
import type { SocialPeer } from '../contracts/messaging';
import { validEmail } from '../contracts/social';
import { money, suggestions } from './money';
import { personKey } from './social';

type Direction = 'collect' | 'pay';
type CounterpartyBalance = {
  name: string;
  amount: number;
  groups: Pick<Group, 'id' | 'name'>[];
  email?: string;
};

export type CurrencyHighlight = {
  currency: Currency;
  collect?: CounterpartyBalance;
  pay?: CounterpartyBalance;
};

/** Rank open settlement payments, not expenses or members' overall group balances. */
export function balanceHighlights(groups: Group[], peers: SocialPeer[] = []): CurrencyHighlight[] {
  const memberships = new Map<string, SocialPeer>();
  const slotKey = (groupId: string, memberId: string) => `${groupId}:${memberId}`;
  for (const peer of peers) {
    for (const { groupId, memberId } of peer.memberships) {
      memberships.set(slotKey(groupId, memberId), peer);
    }
  }

  type Payments = Map<string, { direction: Direction; balance: CounterpartyBalance }>;
  const byCurrency = new Map<Currency, Payments>();
  for (const group of groups) {
    const members = new Map(group.members.map(member => [member.id, member]));
    for (const { from, to, amount } of suggestions(group)) {
      if (from !== group.viewerId && to !== group.viewerId) continue;
      const direction = to === group.viewerId ? 'collect' : 'pay';
      const member = members.get(direction === 'collect' ? from : to);
      if (!member) continue;

      const slot = slotKey(group.id, member.id);
      const peer = memberships.get(slot);
      // Only the built-in samples identify simulated people by name. Never
      // merge distinct unlinked members just because they share a name.
      const identity = peer ? `peer:${peer.id}`
        : group.sample ? `sample:${personKey(member.name)}` : `slot:${slot}`;
      const key = `${direction}:${identity}`;
      const currency = group.currency ?? 'INR';
      let balances = byCurrency.get(currency);
      if (!balances) byCurrency.set(currency, balances = new Map());

      const existing = balances.get(key);
      const groupRef = { id: group.id, name: group.name };
      if (existing) {
        existing.balance.amount += amount;
        existing.balance.groups.push(groupRef);
        continue;
      }

      const email = peer?.profile.visibility.email === 'public' ? peer.profile.email.trim() : '';
      balances.set(key, { direction, balance: {
        name: member.name, amount, groups: [groupRef], email: email && validEmail(email) ? email : undefined,
      } });
    }
  }

  return [...byCurrency].map(([currency, balances]) => {
    const best: CurrencyHighlight = { currency };
    for (const { direction, balance } of balances.values()) {
      const current = best[direction];
      if (!current || balance.amount > current.amount ||
          (balance.amount === current.amount && balance.name.localeCompare(current.name, 'en') < 0)) {
        best[direction] = balance;
      }
    }
    return best;
  });
}

export function reminderEmail(balance: CounterpartyBalance, currency: Currency): string {
  const subject = 'Splitdvide payment reminder';
  const amount = `${money(balance.amount, currency)} (${currency})`;
  const context = balance.groups.length === 1 ? ` in ${balance.groups[0].name}` : ' across our shared groups';
  const body = `Hi ${balance.name},\r\n\r\nJust a friendly reminder: there’s a pending Splitdvide payment of ${amount}${context}. Could you settle up when you get a chance? If you’ve already paid, thank you!\r\n`;
  const to = encodeURIComponent(balance.email ?? '').replace('%40', '@');
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
