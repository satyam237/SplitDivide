import type { Expense, ExpenseEdit, ExpenseFields, Group } from '../contracts/ledger';
import { change, paymentParts, positions } from './money';

export function shareChanges(before: ExpenseFields, after: ExpenseFields) {
  const oldShares = new Map(before.shares.map(s => [s.memberId, s.amount]));
  const newShares = new Map(after.shares.map(s => [s.memberId, s.amount]));
  return Array.from(new Set([...oldShares.keys(), ...newShares.keys()]))
    .filter(id => oldShares.get(id) !== newShares.get(id))
    .map(memberId => ({ memberId, before: oldShares.get(memberId) ?? 0, after: newShares.get(memberId) ?? 0 }));
}

export function reviseExpense(group: Group, expense: Expense, fields: ExpenseFields, at: string): Expense {
  if (expense.creatorId !== group.viewerId) throw new Error('Only the creator can edit this expense.');
  const { date, description, category, amount, payerId, method, shares } = expense;
  const before = { date, description, category, amount, payerId, method, shares };
  const changes = shareChanges(before, fields);
  const renamed = shares.some(s => s.guestName !== undefined &&
    fields.shares.find(next => next.memberId === s.memberId)?.guestName !== s.guestName);
  if (!changes.length && !renamed && date === fields.date && description === fields.description && category === fields.category &&
      amount === fields.amount && payerId === fields.payerId && method === fields.method) {
    throw new Error('Make a change before saving.');
  }

  const revised = { ...expense, ...fields, version: expense.version + 1 };
  const recipients = new Set([payerId, fields.payerId, ...changes.map(s => s.memberId)]);
  // Payments settle group balances, not individual bills. Include both ends of a
  // subsequent settlement involving a participant, without reallocating any payment.
  const involved = new Set([payerId, ...shares.map(s => s.memberId)]);
  for (const entry of group.entries) {
    if (entry.id === expense.id) break; // newest first, in original insertion order
    if (entry.kind !== 'payment') continue;
    const parties = [entry.from, entry.to, ...paymentParts(entry).map(p => p.memberId)];
    if (parties.some(id => involved.has(id))) {
      for (const id of parties) recipients.add(id);
    }
  }
  recipients.add(expense.creatorId);
  const balances = positions(group);
  // There is no persistent member slot to carry a removed guest's payment.
  for (const guest of shares) {
    if (guest.guestName === undefined) continue;
    const credited = guest.amount + (balances.find(m => m.id === guest.memberId)?.net ?? 0);
    const next = fields.shares.find(s => s.memberId === guest.memberId);
    if (credited > 0 && (!next || next.amount < credited || next.guestName !== guest.guestName)) {
      throw new Error('Keep paid guests and their names, with shares at least as large as the amounts already paid.');
    }
  }
  const edit: ExpenseEdit = {
    at, before,
    recipients: balances.filter(m => recipients.has(m.id)).map(({ id, net }) => ({
      memberId: id, before: net, after: net + change(revised, id) - change(expense, id),
    })),
  };
  return { ...revised, edits: [...(expense.edits ?? []), edit] };
}

// Each revision is stored once. Its successor's "before" is the result of that edit.
export function expenseUpdates(groups: Group[]) {
  return groups.flatMap(group => group.entries.flatMap(entry => {
    if (entry.kind !== 'expense' || !entry.edits) return [];
    return entry.edits.flatMap((edit, index, edits) => {
      const impact = edit.recipients.find(r => r.memberId === group.viewerId);
      if (!impact) return [];
      return [{
        group, expense: entry, edit, impact, after: edits[index + 1]?.before ?? entry,
        version: entry.version - edits.length + index + 1,
      }];
    });
  })).sort((a, b) => b.edit.at.localeCompare(a.edit.at) || b.version - a.version);
}
