import type { InvitationResponse } from './sync';
import type { Ledger, WriteRequest } from './ledger';
import type { AttachmentMeta, AttachmentType } from './attachments';

/** Internal server contract. Only verified sessions can supply Account.id. */
export type Account = { id: string; displayName: string };
export type InviteTarget = { groupId: string; memberId: string };
export type NewAttachment = { name: string; mime: AttachmentType; bytes: Uint8Array };
export type StoredAttachment = { meta: AttachmentMeta; bytes: Uint8Array };
export interface SharedStore {
  read(account: Account): Promise<Ledger>;
  write(account: Account, request: WriteRequest): Promise<Ledger>;
  respond(account: Account, input: InvitationResponse): Promise<void>;
  issue(account: Account, target: InviteTarget): Promise<{ token: string; expiresAt: string }>;
  revoke(account: Account, target: InviteTarget): Promise<void>;
  claim(account: Account, token: string): Promise<Ledger>;
  putAttachment(account: Account, groupId: string, file: NewAttachment): Promise<AttachmentMeta>;
  getAttachment(account: Account, id: string): Promise<StoredAttachment>;
  deleteAccount(account: Account): Promise<void>;
}

/** Translate these codes into safe API responses. Never return internal errors or raw database messages. */
export class LedgerError extends Error {
  constructor(public readonly code: 'forbidden' | 'conflict' | 'invalid' | 'unavailable' | 'disabled' | 'shared' | 'limited') {
    super(code);
  }
}
