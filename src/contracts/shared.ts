import type { Ledger, WriteRequest } from './ledger';

/** Internal server contract. Only verified sessions can supply Account.id. */
export type Account = { id: string; displayName: string };
export type InviteTarget = { groupId: string; memberId: string };
export interface SharedStore {
  read(account: Account): Promise<Ledger>;
  write(account: Account, request: WriteRequest): Promise<Ledger>;
  issue(account: Account, target: InviteTarget): Promise<{ token: string; expiresAt: string }>;
  revoke(account: Account, target: InviteTarget): Promise<void>;
  claim(account: Account, token: string): Promise<Ledger>;
}

/** Translate these codes into safe API responses. Never return internal errors or raw database messages. */
export class LedgerError extends Error {
  constructor(public readonly code: 'forbidden' | 'conflict' | 'invalid' | 'unavailable') {
    super(code);
  }
}
