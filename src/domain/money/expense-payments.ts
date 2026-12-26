import { MAX_AMOUNT, type Expense, type Group, type Payment, type PaymentEntry } from '../../contracts/ledger';
import { change, expensePayers } from './index';

export const sameParties = (a: Payment, b: Pick<Payment, 'from' | 'to'>) => a.from === b.from && a.to === b.to;

/** One-off guests are handled separately. Linked payments keep their actual
 * amounts and endpoints even when a later revision changes the split. */
export function expensePositions(expense: Expense, repayments: PaymentEntry[] = []) {
  const positions = new Map<string, number>();
  if (expense.voided) return positions;
  const ids = new Set([...expense.shares, ...expensePayers(expense)].map(part => part.memberId));
  for (const id of ids) positions.set(id, change(expense, id));
  for (const payment of repayments) {
    if (payment.voided || payment.forExpenseId !== expense.id) continue;
    positions.set(payment.from, (positions.get(payment.from) ?? 0) + payment.amount);
    positions.set(payment.to, (positions.get(payment.to) ?? 0) - payment.amount);
  }
  return positions;
}

/** Match the bill's original debits and credits in stable member order. */
function splitTransfers(expense: Expense): Payment[] {
  const balances = expensePositions(expense);
  const positions = [...balances.keys()].sort().map(id => ({ id, net: balances.get(id)! }));
  const debtors = positions.filter(p => p.net < 0);
  const creditors = positions.filter(p => p.net > 0);
  const transfers: Payment[] = [];
  let index = 0;
  for (const debtor of debtors) {
    let owed = -debtor.net;
    while (owed > 0 && index < creditors.length) {
      const creditor = creditors[index];
      const amount = Math.min(owed, creditor.net);
      transfers.push({ from: debtor.id, to: creditor.id, amount });
      owed -= amount;
      creditor.net -= amount;
      if (!creditor.net) index++;
    }
  }
  return transfers;
}

/** Credit actual money to the same pair of people. An overpayment is owed by
 * its recipient, not by someone else who still has an unpaid share. */
export function expenseTransfers(expense: Expense, repayments: PaymentEntry[] = []) {
  if (expense.voided) return [];
  const split = splitTransfers(expense);
  const residual = new Map<string, Payment>();
  function add(from: string, to: string, amount: number) {
    const forward = from < to;
    const [a, b] = forward ? [from, to] : [to, from];
    const key = `${a}:${b}`;
    residual.set(key, { from: a, to: b, amount: (residual.get(key)?.amount ?? 0) + (forward ? amount : -amount) });
  }
  for (const transfer of split) add(transfer.from, transfer.to, transfer.amount);
  for (const payment of repayments) {
    if (!payment.voided && payment.forExpenseId === expense.id) add(payment.to, payment.from, payment.amount);
  }
  return [...residual.values()].filter(part => part.amount !== 0).map(part => {
    const transfer = part.amount > 0 ? part : { from: part.to, to: part.from, amount: -part.amount };
    return { ...transfer, refund: !split.some(original => sameParties(original, transfer)) };
  });
}

export function expenseRepayments(group: Group, expenseId: string) {
  return group.entries.filter((entry): entry is PaymentEntry =>
    entry.kind === 'payment' && !entry.voided && entry.forExpenseId === expenseId);
}

export function repaymentToUndo(repayments: PaymentEntry[], command: Pick<Payment, 'from' | 'to'> & { paymentId?: string }) {
  const matches = repayments.filter(payment => sameParties(payment, command) &&
    (!command.paymentId || payment.id === command.paymentId));
  // Older clients may omit the ID only if there's exactly one matching payment.
  return matches.length === 1 ? matches[0] : undefined;
}

export function canSetExpenseSharePaid(viewerId: string, { from, to }: Pick<Payment, 'from' | 'to'>, paid: boolean) {
  return viewerId === from || (!paid && viewerId === to);
}

export function hasActiveParties(group: Group, { from, to }: Pick<Payment, 'from' | 'to'>) {
  return [from, to].every(id => group.members.some(member => member.id === id && !member.removedAt));
}

// Keep individual ledger payments inside the existing amount schema even if
// several corrections concentrate a larger total between the same two people.
export const nextSharePaymentAmount = (outstanding: number) => Math.min(outstanding, MAX_AMOUNT);
