import type { Expense, ExpenseRevision, Group, Share } from '../contracts/ledger';
import { expenseRevisions } from './expense';
import { change } from './money';

export type AmountChange = { memberId: string; before: number; after: number };

export type ExpenseNotice = {
  group: Group;
  expense: Expense;
  revision: ExpenseRevision;
  actorId: string;
  at: string;
  version: number;
  before: ExpenseRevision;
  amountBefore: number;
  amountAfter: number;
  payerChanges: AmountChange[];
  shareChanges: AmountChange[];
  balanceImpact: number;
  // Set when shares were edited after a payment; the payment itself is unchanged.
  paidBalance?: { before: number; after: number };
};

function changed(before: Share[], after: Share[]): AmountChange[] {
  const amounts = new Map<string, { before: number; after: number }>();
  for (const part of before) {
    amounts.set(part.memberId, { before: (amounts.get(part.memberId)?.before ?? 0) + part.amount, after: 0 });
  }
  for (const part of after) {
    const value = amounts.get(part.memberId) ?? { before: 0, after: 0 };
    value.after += part.amount;
    amounts.set(part.memberId, value);
  }
  return [...amounts].filter(([, value]) => value.before !== value.after)
    .map(([memberId, value]) => ({ memberId, ...value }));
}

function payers(revision: ExpenseRevision): Share[] {
  return revision.payers?.length ? revision.payers : [{ memberId: revision.payerId, amount: revision.amount }];
}

export function expenseAtRevision(expense: Expense, revision: ExpenseRevision): Expense {
  return { ...expense, ...revision, voided: null, history: undefined };
}

/** Corrections that change the viewer's share or who paid, including the amount difference. */
export function expenseNotices(groups: Group[]): ExpenseNotice[] {
  const notices: ExpenseNotice[] = [];
  for (const group of groups) {
    for (const expense of group.entries) {
      if (expense.kind !== 'expense' || expense.voided) continue;
      const revisions = expenseRevisions(expense);
      for (let index = 1; index < revisions.length; index++) {
        const before = revisions[index - 1];
        const revision = revisions[index];
        if (revision.action !== 'revised') continue;
        const shareChanges = changed(before.shares, revision.shares);
        const payerChanges = changed(payers(before), payers(revision));
        const affected = new Set([
          before.payerId, revision.payerId,
          ...shareChanges.map(part => part.memberId),
          ...payerChanges.map(part => part.memberId),
          ...(revision.paymentAdjustments ?? []).map(part => part.memberId),
        ]);
        if (!affected.has(group.viewerId)) continue;
        const balanceImpact = change(expenseAtRevision(expense, revision), group.viewerId) -
          change(expenseAtRevision(expense, before), group.viewerId);
        notices.push({
          group, expense, revision, actorId: revision.actorId, at: revision.at, version: revision.version,
          before, amountBefore: before.amount, amountAfter: revision.amount,
          payerChanges, shareChanges, balanceImpact,
          ...(() => {
            const part = revision.paymentAdjustments?.find(item => item.memberId === group.viewerId);
            return part ? { paidBalance: { before: part.before, after: part.after } } : {};
          })(),
        });
      }
    }
  }
  return notices.sort((a, b) => b.at.localeCompare(a.at) || b.version - a.version);
}

// A notice is acknowledgement-independent of the ledger. Keying by group and slot
// keeps each recipient's dismissal separate even on a shared browser.
export function noticeKey(group: Group, notice: ExpenseNotice) {
  return `${group.id}:${group.viewerId}:${notice.expense.id}`;
}

/** Compare against the latest acknowledged revision, never an older one. */
export function unreadNotices(notices: ExpenseNotice[], seen: Record<string, number>): ExpenseNotice[] {
  const newest = new Map<string, ExpenseNotice>();
  for (const notice of notices) {
    const key = noticeKey(notice.group, notice);
    if (notice.version <= (seen[key] ?? 0)) continue;
    const current = newest.get(key);
    if (!current || notice.version > current.version) newest.set(key, notice);
  }
  return [...newest.values()].sort((a, b) => b.at.localeCompare(a.at) || b.version - a.version);
}
