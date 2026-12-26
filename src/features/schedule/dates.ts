import { z } from 'zod';
import type { Expense, Group, PersonalEntry } from '../../contracts/ledger';

const id = z.string().regex(/^[a-zA-Z0-9-]{1,64}$/);
const draft = z.strictObject({
  groupId: id, expenseId: id, interval: z.enum(['weekly', 'monthly']),
  date: z.iso.date(), anchor: z.int().min(1).max(31),
});
export type Draft = z.infer<typeof draft>;
export const preferences = z.strictObject({
  drafts: z.array(draft), alerts: z.boolean(), lastAlert: z.iso.date().optional(),
});
export type Preferences = z.infer<typeof preferences>;
export const preferencesKey = (accountId?: string) =>
  'splitdvide:schedule:1:' + (accountId ? 'account:' + accountId : 'preview');

export function advance(item: Draft): Draft {
  // Calendar days, independent of local DST transitions. Preserve the intended
  // day across short months, so January 31 becomes February 28 then March 31.
  const date = new Date(item.date + 'T12:00:00Z');
  if (item.interval === 'weekly') date.setUTCDate(date.getUTCDate() + 7);
  else {
    date.setUTCMonth(date.getUTCMonth() + 2, 0);
    date.setUTCDate(Math.min(item.anchor, date.getUTCDate()));
  }
  return { ...item, date: date.toISOString().slice(0, 10) };
}

type Reminder = { date: string } & (
  { entry: PersonalEntry } | { draft: Draft; group: Group; expense: Expense }
);

export function reminders(groups: Group[], personal: PersonalEntry[], drafts: Draft[]): Reminder[] {
  const result: Reminder[] = [];
  for (const entry of personal) {
    if (entry.direction !== 'spent' && !entry.settledAt && entry.dueDate) {
      result.push({ entry, date: entry.dueDate });
    }
  }
  for (const draft of drafts) {
    const group = groups.find(item => item.id === draft.groupId);
    const expense = group?.entries.find(entry => entry.id === draft.expenseId);
    if (group && expense?.kind === 'expense' && !expense.voided) {
      result.push({ draft, group, expense, date: draft.date });
    }
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

// One generic alarm per date, without transaction descriptions, names, IDs or amounts.
export function calendar(items: { date: string }[]) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Splitdvide//Reminders//EN'];
  for (const day of new Set(items.map(item => item.date))) {
    const date = day.replaceAll('-', '');
    lines.push('BEGIN:VEVENT', 'UID:' + crypto.randomUUID() + '@splitdvide',
      'DTSTAMP:' + stamp, 'DTSTART:' + date + 'T090000', 'DTEND:' + date + 'T091500',
      'SUMMARY:Check Splitdvide reminders', 'CLASS:PRIVATE', 'BEGIN:VALARM', 'TRIGGER:PT0S',
      'ACTION:DISPLAY', 'DESCRIPTION:Check Splitdvide reminders', 'END:VALARM', 'END:VEVENT');
  }
  return [...lines, 'END:VCALENDAR', ''].join('\r\n');
}
