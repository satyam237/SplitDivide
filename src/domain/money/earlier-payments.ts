import type { Entry, Expense, Group, Payment } from '../../contracts/ledger';
import { localDate } from '../dates';
import { change, positions, transferLimit } from './index';

/** Entries arrive newest first. Keep the actual recording time for the audit trail,
 * but insert a backfilled payment before its cutoff on a shared calendar day. */
export function chronologicalEntries(group: Group) {
  const entries = [...group.entries].reverse().sort((a, b) =>
    a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const dates = new Map(entries.filter(e => e.kind === 'expense').map(e => [e.id, e.date]));
  const before = new Map<string, Entry[]>();
  const ordinary = entries.filter(entry => {
    if (entry.kind !== 'payment' || !entry.beforeExpenseId || dates.get(entry.beforeExpenseId) !== entry.date) return true;
    const payments = before.get(entry.beforeExpenseId) ?? [];
    payments.push(entry);
    before.set(entry.beforeExpenseId, payments);
    return false;
  });
  return ordinary.flatMap(entry => [...(before.get(entry.id) ?? []), entry]);
}

type PaymentWindow = { after: Expense; before: Expense; latestDate: string; payments: Payment[] };

/** Walk backwards once, taking a snapshot just before each live expense. A later
 * split can reverse a debt, but a later repayment must not be counted twice. */
export function earlierPayments(group: Group): PaymentWindow[] {
  const entries = chronologicalEntries(group).filter(entry => !entry.voided);
  const expenses = entries.filter(entry => entry.kind === 'expense');
  if (expenses.length < 2) return [];
  const balances = positions(group).map(member => ({ ...member, canSend: Infinity, canReceive: Infinity }));
  const viewer = balances.find(m => m.id === group.viewerId);
  if (!viewer) return [];
  const today = localDate();
  const windows: PaymentWindow[] = [];
  for (const entry of entries.reverse()) {
    for (const member of balances) {
      // An extra payment here would also change every later running balance.
      // Reserve enough to cover recorded transfers in the same direction.
      if (entry.kind === 'payment' && !(entry.settlementId && member.id === group.ownerId)) {
        if (entry.from === member.id) member.canSend = Math.min(member.canSend, -member.net);
        if (entry.to === member.id) member.canReceive = Math.min(member.canReceive, member.net);
      }
      member.net -= change(entry, member.id);
    }
    if (entry.kind !== 'expense') continue;
    expenses.pop();
    const after = expenses.at(-1);
    if (!after || after.date > today) continue;
    const payments: Payment[] = [];
    for (const other of balances) {
      if (other === viewer) continue;
      for (const [sender, receiver] of [[viewer, other], [other, viewer]]) {
        const amount = Math.min(transferLimit(group, sender, receiver), sender.canSend, receiver.canReceive);
        if (amount > 0) payments.push({ from: sender.id, to: receiver.id, amount });
      }
    }
    if (payments.length) windows.push({ after, before: entry, latestDate: entry.date < today ? entry.date : today, payments });
  }
  return windows;
}
