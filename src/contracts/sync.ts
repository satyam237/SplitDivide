import { z } from 'zod';

const id = z.string().min(1).max(64).regex(/^[a-zA-Z0-9-]+$/);
export const inviteToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const target = z.object({ groupId: id, memberId: id });
const invitation = z.strictObject({ action: z.literal('respond'), id: z.uuid(), decision: z.enum(['join', 'decline', 'cancel']) });
export type InvitationResponse = z.infer<typeof invitation>;
export const inviteRequest = z.discriminatedUnion('action', [
  invitation,
  target.extend({ action: z.literal('issue') }),
  target.extend({ action: z.literal('revoke') }),
  z.object({ action: z.literal('claim'), token: inviteToken, confirmed: z.literal(true) }),
]);
export const issuedInvite = z.object({ token: inviteToken, expiresAt: z.iso.datetime() });
export const syncAck = z.object({ ok: z.literal(true) });
export const ledgerHint = 'ledger_changed';
export function accountTopic(accountId: string) { return `splitdvide:ledger:${accountId}`; }
