import { z } from 'zod';
import { MAX_ATTACHMENTS, attachmentMetaSchema, type AttachmentMeta } from './attachments';

const id = z.string().min(1).max(64).regex(/^[a-zA-Z0-9-]+$/);
export const personName = z.string().trim().min(1).max(36);
export const groupName = z.string().trim().min(1).max(60);
const groupDescription = z.string().trim().max(300);
// Small, locally cropped JPEGs only. No third-party image requests in a shared ledger.
export const MAX_GROUP_PHOTO_LENGTH = 22_000;
const groupPhoto = z.string().max(MAX_GROUP_PHOTO_LENGTH).regex(/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/);
export const MAX_AMOUNT = 99_999_999_999;
export const amount = z.int().positive().max(MAX_AMOUNT);
export const themes = ['trip', 'home', 'food', 'other'] as const;
export const categories = ['Food', 'Travel', 'Stay', 'Groceries', 'Bills', 'Other'] as const;
export const currencies = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'] as const;
export type Currency = (typeof currencies)[number];
const currency = z.enum(currencies);
const member = z.object({ id, name: personName, removedAt: z.iso.datetime().nullish() });
const share = z.object({ memberId: id, amount: z.int().min(0).max(99_999_999_999) });
const roundingMode = z.enum(['none', 'up', 'down']);
const payerPart = z.object({ memberId: id, amount });
const receiptItem = z.object({
  name: z.string().trim().min(1).max(80), amount, memberIds: z.array(id).max(50).optional(),
});
// Someone outside the group who shares one expense only. The payer fronts their share.
const guest = z.object({ id, name: personName, amount: z.int().min(0).max(99_999_999_999), paidAt: z.iso.datetime().nullish() });
const base = z.object({ id, date: z.iso.date(), createdAt: z.iso.datetime(), creatorId: id, version: z.int().positive() });
const expenseInput = z.object({
  description: z.string().trim().min(1).max(90), category: z.enum(categories),
  amount, payerId: id, method: z.enum(['equal', 'exact', 'percent', 'share']),
  rounding: roundingMode.optional(),
  shares: z.array(share.extend({
    // Keep entered percentages (basis points) and share units for editing.
    weight: z.int().min(0).max(1_000_000).optional(),
  })).min(1).max(50),
  // Optional multi-payer breakdown. Older entries only have payerId for the full total.
  payers: z.array(payerPart).min(1).max(50).nullish(),
  guests: z.array(guest).max(10).nullish(),
  // Optional receipt line items and item assignments. Amounts stay in group minor units.
  items: z.array(receiptItem).max(60).nullish(),
  // Receipt metadata only; file bytes live outside the ledger snapshot.
  attachments: z.array(attachmentMetaSchema).max(MAX_ATTACHMENTS).nullish(),
});
const expenseFields = expenseInput.extend({
  // A maximum-size bill can round up one minor unit beyond the input limit.
  shares: z.array(expenseInput.shape.shares.element.extend({ amount: z.int().min(0).max(100_000_000_000) })).min(1).max(50),
  guests: z.array(guest.extend({ amount: z.int().min(0).max(100_000_000_000) })).max(10).nullish(),
  // Only the ledger can record the pre-rounding inputs.
  originalSplit: z.object({
    shares: expenseInput.shape.shares,
    guests: z.array(guest.pick({ id: true, amount: true })).max(10),
  }).optional(),
});
const paymentFields = z.object({ from: id, to: id, amount });
const settlementMode = z.enum(['direct', 'leader']);
const settlementRoute = z.object({
  kind: z.literal('settlementRoute'), id, mode: settlementMode, creatorId: id, createdAt: z.iso.datetime(),
});
export const personalCategories = ['Food', 'Travel', 'Groceries', 'Shopping', 'Health', 'Subscription', 'Bill', 'Loan', 'Other'] as const;
const personalFields = z.object({
  direction: z.enum(['spent', 'lent', 'owed']), person: personName.nullish(), amount,
  reason: z.string().trim().min(1).max(90), category: z.enum(personalCategories),
  tag: z.string().trim().min(1).max(24).nullish(), date: z.iso.date(), dueDate: z.iso.date().nullish(),
});
function validPersonalRecord(record: z.infer<typeof personalFields> & { settledAt?: string | null }) {
  return record.direction === 'spent'
    ? record.person == null && record.dueDate == null && record.settledAt == null
    : !!record.person;
}
const personalEntry = personalFields.extend({
  id, createdAt: z.iso.datetime(), version: z.int().positive(), settledAt: z.iso.datetime().nullish(),
}).refine(validPersonalRecord);
const reason = z.string().trim().min(1).max(200);
const voidedInfo = z.object({ at: z.iso.datetime(), by: id, reason });
const revision = expenseFields.extend({
  date: z.iso.date(), version: z.int().positive(), action: z.enum(['created', 'revised', 'voided']),
  actorId: id, at: z.iso.datetime(), reason: reason.optional(),
  // Recorded at edit time so notices still describe the edit after later payments.
  paymentAdjustments: z.array(z.object({ memberId: id, before: z.int(), after: z.int() })).max(50).optional(),
});
const entry = z.discriminatedUnion('kind', [
  base.extend({ kind: z.literal('expense'), ...expenseFields.shape,
    voided: voidedInfo.nullish(), history: z.array(revision).max(100).optional() }),
  base.extend({ kind: z.literal('payment'), ...paymentFields.shape, voided: voidedInfo.nullish(),
    // An explicit cutoff also orders a late payment between same-day expenses.
    beforeExpenseId: id.optional(),
    // A repayment recorded against an individual expense, not a group settlement.
    forExpenseId: id.optional(),
    // Derived at commit, never taken from a payment request.
    settlementId: id.optional() }),
]);
const group = z.object({
  id, name: groupName, theme: z.enum(themes), currency: currency.default('INR'),
  viewerId: id, members: z.array(member).min(1).max(50), entries: z.array(entry),
  revision: z.int().nonnegative(), sample: z.boolean(),
  // Member slot, not an auth ID. Missing only on snapshots saved before routing.
  ownerId: id.optional(), settlement: settlementRoute.nullish(),
  description: groupDescription.optional(), photo: groupPhoto.nullish(),
  membersCanAdd: z.boolean().optional(), membersCanEdit: z.boolean().optional(),
  adminIds: z.array(id).optional(), adminCandidates: z.array(id).nullish(),
  pendingCount: z.int().nonnegative().optional(),
  pendingInvites: z.array(z.object({ id: z.uuid(), inviter: id, name: personName.optional(), peerId: z.uuid().optional() })).optional(),
  expenseRounding: z.object({
    kind: z.literal('expenseRounding'), id, mode: roundingMode, creatorId: id, createdAt: z.iso.datetime(),
  }).nullish(),
  // Only slots this viewer can manage. No provider identities are exposed.
  inviteSlots: z.array(id).nullish(),
  issuedInvites: z.array(z.object({ memberId: id, expiresAt: z.iso.datetime() })).nullish(),
});
export const ledgerSchema = z.object({ profile: personName, groups: z.array(group),
  groupInvites: z.array(z.object({ id: z.uuid(), groupName, inviter: personName, expiresAt: z.iso.datetime() })).optional(),
  // Shared reads report storage availability. Older snapshots and preview omit this.
  personalEnabled: z.boolean().optional(),
  attachmentsEnabled: z.boolean().optional(),
  // Private to the signed-in account. Older stored snapshots default to an empty list.
  personal: z.array(personalEntry).max(1000).default([]) });
const targeted = z.object({ groupId: id, revision: z.int().nonnegative() });
const peerIds = z.array(z.uuid().toLowerCase()).min(1).max(49).refine(ids => new Set(ids).size === ids.length);
export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('createGroup'), name: groupName, theme: z.enum(themes),
    currency: currency.optional(), names: z.array(personName).max(49),
    peerIds: peerIds.optional(), membersCanAdd: z.boolean().optional(), membersCanEdit: z.boolean().optional() }),
  targeted.extend({ type: z.literal('addPeople'), peerIds }),
  targeted.extend({ type: z.literal('setMemberAccess'), membersCanAdd: z.boolean(), membersCanEdit: z.boolean().optional(),
    adminIds: z.array(id).max(49).refine(ids => new Set(ids).size === ids.length).optional() }),
  targeted.extend({ type: z.literal('updateGroup'), name: groupName, description: groupDescription,
    photo: groupPhoto.nullable(), rounding: roundingMode.optional() }),
  targeted.extend({ type: z.literal('deleteGroup') }),
  targeted.extend({ type: z.literal('addMember'), name: personName }),
  z.object({ type: z.literal('removeMember'), groupId: id, revision: z.int().nonnegative(), memberId: id }),
  targeted.extend({ type: z.literal('addExpense'), date: z.iso.date(), ...expenseInput.shape }),
  targeted.extend({ type: z.literal('reviseExpense'), id, version: z.int().positive(), date: z.iso.date(), ...expenseInput.shape }),
  targeted.extend({ type: z.literal('voidExpense'), id, version: z.int().positive(), reason }),
  targeted.extend({ type: z.literal('voidPayment'), id, version: z.int().positive(), reason }),
  targeted.extend({ type: z.literal('setGuestPaid'), id, version: z.int().positive(), guestId: id, paid: z.boolean() }),
  targeted.extend({ type: z.literal('setExpenseSharePaid'), id, version: z.int().positive(),
    from: id, to: id, paid: z.boolean(), paymentId: id.optional() }).refine(c => !c.paid || !c.paymentId),
  targeted.extend({ type: z.literal('recordPayment'), ...paymentFields.shape }),
  targeted.extend({ type: z.literal('recordEarlierPayment'), ...paymentFields.shape, beforeExpenseId: id, date: z.iso.date() }),
  targeted.extend({ type: z.literal('setSettlementRoute'), mode: settlementMode }),
  targeted.extend({ type: z.literal('setExpenseRounding'), mode: roundingMode }),
  z.object({ type: z.literal('addPersonal'), ...personalFields.shape }).refine(validPersonalRecord),
  z.object({ type: z.literal('revisePersonal'), id, version: z.int().positive(), ...personalFields.shape }).refine(validPersonalRecord),
  z.object({ type: z.literal('settlePersonal'), id, version: z.int().positive(), settled: z.boolean() }),
  z.object({ type: z.literal('deletePersonal'), id, version: z.int().positive() }),
  z.object({ type: z.literal('rename'), name: personName }),
  z.object({ type: z.literal('removeSamples') }),
]);
export const requestSchema = z.object({ operationId: z.uuid(), command: commandSchema });
export type Ledger = z.infer<typeof ledgerSchema>;
export type Group = z.infer<typeof group>;
export type Member = z.infer<typeof member>;
export type Entry = z.infer<typeof entry>;
export type Expense = Extract<Entry, { kind: 'expense' }>;
export type ExpenseRevision = z.infer<typeof revision>;
export type PersonalEntry = z.infer<typeof personalEntry>;
export type Share = Expense['shares'][number];
export type ExpenseAttachment = AttachmentMeta;
export type Guest = z.infer<typeof guest>;
export type Payment = z.infer<typeof paymentFields>;
export type RoundingMode = z.infer<typeof roundingMode>;
export type SettlementMode = z.infer<typeof settlementMode>;
export type PaymentEntry = Extract<Entry, { kind: 'payment' }>;
export type ReceiptItem = z.infer<typeof receiptItem>;
export type PayerPart = z.infer<typeof payerPart>;
export type Command = z.infer<typeof commandSchema>;
export type WriteRequest = z.infer<typeof requestSchema>;
export type LedgerClient = {
  read(): Promise<Ledger>;
  write(request: WriteRequest): Promise<Ledger>;
};
export type Save = (command: Command) => Promise<void>;
