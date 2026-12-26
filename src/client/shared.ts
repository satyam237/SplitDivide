import { ledgerSchema, type LedgerClient } from '../contracts/ledger';
import type { InviteTarget } from '../contracts/shared';

export const shared = process.env.NEXT_PUBLIC_SHARED_LEDGER === 'true';
export class SignedOut extends Error {}

async function call(body?: unknown) {
  const response = await fetch('/api/ledger', {
    cache: 'no-store',
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.status === 401) throw new SignedOut('Sign in again.');
  if (response.status === 409) throw new Error('This group changed. Review the latest balances and try again.');
  if (response.status === 403) throw new Error('You don’t have access or this invite has expired.');
  if (response.status === 400) throw new Error('Check the changes and try again.');
  if (!response.ok) throw new Error('Couldn’t connect to shared groups. Try again.');
  return response.json();
}

export const sharedClient: LedgerClient = {
  async read() { return ledgerSchema.parse(await call()); },
  async write(request) { return ledgerSchema.parse(await call({ type: 'write', request })); },
};

export async function issueInvite(target: InviteTarget): Promise<string> {
  return (await call({ type: 'issue', target })).token;
}

export async function joinGroup(token: string) {
  return ledgerSchema.parse(await call({ type: 'claim', token }));
}
