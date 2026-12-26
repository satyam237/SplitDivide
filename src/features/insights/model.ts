import type { Entry, Group, PersonalEntry } from '../../contracts/ledger';
import { localDate } from '../../domain/dates';
import { money } from '../../domain/money';

export function shiftMonth(month: string, offset: number) {
  const date = new Date(`${month}-01T12:00:00`);
  date.setMonth(date.getMonth() + offset);
  return localDate(date).slice(0, 7);
}

type Month = {
  month: string; total: number; personal: number; shared: number; categories: Record<string, number>;
};

export function spendingByMonth(groups: Group[], personal: PersonalEntry[], lastMonth: string, currency = 'INR') {
  const months: Month[] = Array.from({ length: 6 }, (_, index) => ({
    month: shiftMonth(lastMonth, index - 5), total: 0, shared: 0, personal: 0, categories: {},
  }));
  const byMonth = new Map(months.map(item => [item.month, item]));
  function record(date: string, category: string, source: 'personal' | 'shared', amount: number) {
    const item = byMonth.get(date.slice(0, 7));
    if (!item || !amount) return;
    const label = category === 'Bill' ? 'Bills' : category;
    item[source] += amount;
    item.total += amount;
    item.categories[label] = (item.categories[label] ?? 0) + amount;
  }
  for (const group of groups) {
    if ((group.currency ?? 'INR') !== currency) continue;
    for (const entry of group.entries) {
      if (entry.kind !== 'expense' || entry.voided) continue;
      // Money fronted for others and repayments are never the viewer's consumption.
      const share = entry.shares.find(item => item.memberId === group.viewerId);
      if (share) record(entry.date, entry.category, 'shared', share.amount);
    }
  }
  if (currency === 'INR') {
    for (const entry of personal) {
      if (entry.direction === 'spent') record(entry.date, entry.category, 'personal', entry.amount);
    }
  }
  return months;
}

export const emptyFilters = { query: '', person: '', group: '', category: '', from: '', to: '' };
export type Filters = typeof emptyFilters;
export function isFiltering(filters: Filters) {
  return Object.values(filters).some(value => value.trim());
}

const normalize = (value: string) => value.normalize('NFKC').trim().toLowerCase();
function matches(filters: Filters, date: string, category: string, people: string[], fields: string[]) {
  if ((filters.from && date < filters.from) || (filters.to && date > filters.to)) return false;
  if (filters.person && !people.includes(filters.person)) return false;
  if (filters.category && filters.category !== category) return false;
  const query = normalize(filters.query);
  return !query || normalize([...fields, ...people, category, date].join(' ')).includes(query);
}

function participants(group: Group, entry: Entry) {
  const ids = entry.kind === 'payment' ? [entry.from, entry.to] : [entry.payerId, ...entry.shares.map(s => s.memberId)];
  const people = group.members.filter(member => ids.includes(member.id)).map(member => member.name);
  if (entry.kind === 'expense') people.push(...(entry.guests ?? []).map(guest => guest.name));
  return people;
}

export function filterActivity(groups: Group[], filters: Filters): Group[] {
  if (!isFiltering(filters)) return groups;
  return groups.flatMap(group => {
    if (filters.group && filters.group !== group.id) return [];
    const entries = group.entries.filter(entry => {
      const people = participants(group, entry);
      const category = entry.kind === 'payment' ? 'Payment' : entry.category;
      const title = entry.kind === 'payment' ? 'Paid' : entry.description;
      return matches(filters, entry.date, category, people, [
        group.name, title, money(entry.amount), String(entry.amount / 100), entry.voided ? 'Voided' : '',
      ]);
    });
    return entries.length ? [{ ...group, entries }] : [];
  });
}

export function filterPersonal(personal: PersonalEntry[], filters: Filters) {
  if (!isFiltering(filters)) return personal;
  return personal.filter(entry => matches(filters, entry.date, entry.category, entry.person ? [entry.person] : [], [
    entry.reason, entry.tag ?? '', entry.direction, entry.settledAt ? 'Settled' : '', money(entry.amount), String(entry.amount / 100),
  ]));
}
