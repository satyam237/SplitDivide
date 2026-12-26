import { z } from 'zod';
import { ledgerSchema, requestSchema, type LedgerClient, type WriteRequest } from '../contracts/ledger';
import { apply } from '../domain/apply';
import { preview } from '../fixtures/preview';
import { deletePreviewReceipts } from './attachments';

export const storageKey = 'splitdvide:preview:1';
const snapshot = z.object({ ledger: ledgerSchema, operations: z.record(z.uuid(), z.string()) });

function load(): z.infer<typeof snapshot> {
  const raw = localStorage.getItem(storageKey);
  if (raw === null) {
    const initial = { ledger: preview(), operations: {} };
    localStorage.setItem(storageKey, JSON.stringify(initial));
    return initial;
  }
  const saved = snapshot.parse(JSON.parse(raw));
  // In the original device-only preview the creator always occupied the first slot.
  // Shared groups instead use the role recorded in the database.
  for (const group of saved.ledger.groups) group.ownerId ??= group.members[0].id;
  return saved;
}

async function commit(input: WriteRequest) {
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
  if (command.type === 'deleteGroup') {
    const group = ledger.groups.find(g => g.id === command.groupId);
    const ids = new Set<string>();
    for (const entry of group?.entries ?? []) {
      if (entry.kind !== 'expense') continue;
      for (const version of [entry, ...(entry.history ?? [])]) {
        for (const file of version.attachments ?? []) ids.add(file.id);
      }
    }
    // The ledger is already committed; a separate IndexedDB failure can't roll it back.
    await deletePreviewReceipts(ids).catch(() => console.warn('Could not clear local receipt files.'));
  }
  return next;
}

export const previewClient: LedgerClient = {
  async read() { return load().ledger; },
  async write(input) {
    return navigator.locks ? navigator.locks.request(storageKey, () => commit(input)) : commit(input);
  },
};
