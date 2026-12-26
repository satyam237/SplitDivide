import { z } from 'zod';

const id = z.string().min(1).max(64).regex(/^[a-zA-Z0-9-]+$/);
export const personName = z.string().trim().min(1).max(36);
export const groupName = z.string().trim().min(1).max(60);
export const amount = z.int().positive().max(99_999_999_999);
export const themes = ['trip', 'home', 'food', 'other'] as const;
export const categories = ['Food', 'Travel', 'Stay', 'Groceries', 'Bills', 'Other'] as const;
const member = z.object({ id, name: personName });
// A guest belongs to one expense. An empty guestName means anonymous; absent means a member.
const share = z.object({
  memberId: id, amount: z.int().min(0).max(99_999_999_999),
  guestName: z.string().trim().max(36).optional(),
});
const base = z.object({ id, date: z.iso.date(), createdAt: z.iso.datetime(), creatorId: id, version: z.int().positive() });
const expenseFields = z.object({
  date: z.iso.date(),
  description: z.string().trim().min(1).max(90), category: z.enum(categories),
  amount, payerId: id, method: z.enum(['equal', 'exact']), shares: z.array(share).min(1).max(50),
});
// Corrections belong to the bill, not to the list of charges. Old snapshots have no edits.
const expenseEdit = z.object({
  at: z.iso.datetime(), before: expenseFields,
  recipients: z.array(z.object({ memberId: id, before: z.int(), after: z.int() })),
});
const paymentFields = z.object({
  from: id, to: id, amount,
  // Absent on ordinary (including legacy) payments: all credit goes to the sender.
  allocations: z.array(z.object({ memberId: id, amount })).min(1).max(50).optional(),
});
const entry = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('expense'), ...expenseFields.shape, edits: z.array(expenseEdit).optional() }),
  base.extend({ kind: z.literal('payment'), ...paymentFields.shape }),
]);
const group = z.object({
  id, name: groupName, theme: z.enum(themes), currency: z.literal('INR'),
  viewerId: id, invitableIds: z.array(id).optional(), members: z.array(member).min(1).max(50), entries: z.array(entry),
  revision: z.int().nonnegative(), sample: z.boolean(),
});
export const ledgerSchema = z.object({ profile: personName, groups: z.array(group) });
const targeted = z.object({ groupId: id, revision: z.int().nonnegative() });
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('createGroup'), name: groupName, theme: z.enum(themes), names: z.array(personName).max(49) }),
  targeted.extend({ type: z.literal('addMember'), name: personName }),
  targeted.extend({ type: z.literal('addExpense'), ...expenseFields.shape }),
  targeted.extend({ type: z.literal('editExpense'), expenseId: id, version: z.int().positive(), ...expenseFields.shape }),
  targeted.extend({ type: z.literal('recordPayment'), ...paymentFields.shape }),
  z.object({ type: z.literal('rename'), name: personName }),
  z.object({ type: z.literal('removeSamples') }),
]);
export const requestSchema = z.object({ operationId: z.uuid(), command: commandSchema });
export type Ledger = z.infer<typeof ledgerSchema>;
export type Group = z.infer<typeof group>;
export type Member = z.infer<typeof member>;
export type Entry = z.infer<typeof entry>;
export type Expense = Extract<Entry, { kind: 'expense' }>;
export type ExpenseFields = z.infer<typeof expenseFields>;
export type ExpenseEdit = z.infer<typeof expenseEdit>;
export type Share = Expense['shares'][number];
export type Payment = z.infer<typeof paymentFields>;
export type Command = z.infer<typeof commandSchema>;
export type WriteRequest = z.infer<typeof requestSchema>;
export type LedgerClient = {
  read(): Promise<Ledger>;
  write(request: WriteRequest): Promise<Ledger>;
};
export type Save = (command: Command) => Promise<void>;
