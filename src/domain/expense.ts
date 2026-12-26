import type { Expense, ExpenseRevision } from '../contracts/ledger';

// When an expense is added on someone else's behalf, the designated payer owns edits.
export function canEditExpense(expense: Expense, memberId: string) {
  return !expense.voided && expense.payerId === memberId;
}

export function expenseValues(expense: Expense) {
  const { description, category, amount, date, payerId, method, shares, payers, guests, items, attachments } = expense;
  return { description, category, amount, date, payerId, method, shares,
    rounding: expense.rounding, originalSplit: expense.originalSplit,
    ...(payers?.length ? { payers } : {}),
    guests: guests ?? null, ...(items?.length ? { items } : {}),
    attachments: attachments ?? null };
}

/** Full revision list, including a synthesized first entry for expenses saved before history existed. */
export function expenseRevisions(expense: Expense): ExpenseRevision[] {
  return expense.history?.length ? expense.history : [{
    ...expenseValues(expense), version: expense.version, action: 'created', actorId: expense.creatorId, at: expense.createdAt,
  }];
}

/** Keep the created event and the most recent revisions within the stored schema bound. */
export function appendRevision(history: ExpenseRevision[], item: ExpenseRevision) {
  const items = [...history, item];
  return items.length > 100 ? [items[0], ...items.slice(-99)] : items;
}
