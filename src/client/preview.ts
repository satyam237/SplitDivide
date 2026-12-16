import { z } from 'zod';
import { ledgerSchema, requestSchema, type LedgerClient, type WriteRequest } from '../contracts/ledger';
import { apply } from '../domain/apply';
import { preview } from '../fixtures/preview';

export const storageKey = 'splitdvide:preview:1';
const snapshot = z.object({ ledger: ledgerSchema, operations: z.record(z.uuid(), z.string()) });

function load(): z.infer<typeof snapshot> {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) {
    const initial = { ledger: preview(), operations: {} };
    localStorage.setItem(storageKey, JSON.stringify(initial));
    return initial;
  }
  return snapshot.parse(JSON.parse(raw));
}

function commit(input: WriteRequest) {
  const { operationId, command } = requestSchema.parse(input);
  const { ledger, operations } = load();
  const payload = JSON.stringify(command);
  if (operations[operationId]) {
    if (operations[operationId] !== payload) throw new Error('Request already used for a different change.');
    return ledger;
  }
  const next = ledgerSchema.parse(apply(ledger, command, operationId));
  // Keep a bounded retry window in the device-only demo. No personal data is sent anywhere.
  const recent = Object.fromEntries(Object.entries(operations).slice(-99));
  localStorage.setItem(storageKey, JSON.stringify({ ledger: next, operations: { ...recent, [operationId]: payload } }));
  return next;
}

export const previewClient: LedgerClient = {
  async read() { return load().ledger; },
  async write(input) {
    return navigator.locks ? navigator.locks.request(storageKey, () => commit(input)) : commit(input);
  },
};
