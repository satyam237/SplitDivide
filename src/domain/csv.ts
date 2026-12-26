import type { Group, PersonalEntry } from '../contracts/ledger';
import { expensePayers } from './money';

function cell(value: string | number | null | undefined) {
  const text = value == null ? '' : String(value);
  // Prevent spreadsheet formula execution when opening exported files.
  const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
}

const row = (values: (string | number | null | undefined)[]) => values.map(cell).join(',');

export function activityCsv(groups: Group[]) {
  const lines = [row(['Group', 'Date', 'Type', 'Description', 'Category', 'Amount', 'Currency',
    'Paid by', 'Shares', 'Status', 'Created by', 'Created at', 'Reason'])];
  const name = (group: Group, id: string) => group.members.find(member => member.id === id)?.name ?? id;
  for (const group of groups) {
    for (const entry of group.entries) {
      const voided = Boolean(entry.voided);
      if (entry.kind === 'payment') {
        lines.push(row([group.name, entry.date, 'Payment', `${name(group, entry.from)} paid ${name(group, entry.to)}`,
          'Payment', (entry.amount / 100).toFixed(2), group.currency, name(group, entry.from), '',
          voided ? 'Voided' : 'Recorded', name(group, entry.creatorId), entry.createdAt,
          entry.voided?.reason]));
      } else {
        const payers = expensePayers(entry).map(part => `${name(group, part.memberId)} ${(part.amount / 100).toFixed(2)}`).join('; ');
        const shares = entry.shares.map(share => `${name(group, share.memberId)} ${(share.amount / 100).toFixed(2)}`).join('; ');
        lines.push(row([group.name, entry.date, 'Expense', entry.description, entry.category,
          (entry.amount / 100).toFixed(2), group.currency, payers, shares,
          voided ? 'Voided' : 'Recorded', name(group, entry.creatorId), entry.createdAt, entry.voided?.reason]));
      }
    }
  }
  return lines.join('\r\n') + '\r\n';
}

export function personalCsv(personal: PersonalEntry[]) {
  const lines = [row(['Type', 'Date', 'Person', 'Reason', 'Category', 'Tag', 'Amount', 'Currency',
    'Due date', 'Status', 'Created at'])];
  for (const entry of personal) {
    lines.push(row([entry.direction === 'spent' ? 'Expense' : entry.direction === 'lent' ? 'Lent' : 'Owed',
      entry.date, entry.person, entry.reason, entry.category, entry.tag,
      (entry.amount / 100).toFixed(2), 'INR', entry.dueDate,
      entry.settledAt ? 'Settled' : entry.direction === 'spent' ? 'Recorded' : 'Open', entry.createdAt]));
  }
  return lines.join('\r\n') + '\r\n';
}
