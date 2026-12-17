import { ledgerSchema, requestSchema, type Ledger, type WriteRequest } from '../contracts/ledger';

const DB = 'splitdvide-offline';
const STORE = 'account';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('Offline storage unavailable.')); return; }
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function read<T>(key: string): Promise<T | null> {
  try {
    const db = await open();
    try {
      return await new Promise<T | null>((resolve, reject) => {
        const request = db.transaction(STORE).objectStore(STORE).get(key);
        request.onsuccess = () => resolve((request.result as T | undefined) ?? null);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  } catch { return null; }
}

async function write(key: string, value: unknown): Promise<boolean> {
  try {
    const db = await open();
    try {
      return await new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(value, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  } catch { return false; }
}

async function remove(key: string): Promise<void> {
  try {
    const db = await open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally { db.close(); }
  } catch { /* Storage may be unavailable in private mode. */ }
}

export async function readCachedLedger(accountId: string): Promise<Ledger | null> {
  const value = await read<unknown>(`ledger:${accountId}`);
  if (!value) return null;
  try { return ledgerSchema.parse(value); } catch { return null; }
}

export function cacheLedger(accountId: string, ledger: Ledger) {
  return write(`ledger:${accountId}`, ledger);
}

export async function readQueue(accountId: string): Promise<WriteRequest[]> {
  const value = await read<unknown>(`queue:${accountId}`);
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const parsed = requestSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export function replaceQueue(accountId: string, queue: WriteRequest[]) {
  return write(`queue:${accountId}`, queue);
}

export async function queueWrite(accountId: string, request: WriteRequest) {
  const queue = await readQueue(accountId);
  if (queue.some(item => item.operationId === request.operationId)) return true;
  return write(`queue:${accountId}`, [...queue, request]);
}

export async function clearOffline(accountId: string) {
  await Promise.all([remove(`ledger:${accountId}`), remove(`queue:${accountId}`)]);
}
