import { MAX_ATTACHMENT_BYTES, sniffAttachmentType, type AttachmentClient } from '../contracts/attachments';

const databaseName = 'splitdvide-attachments';
const storeName = 'files';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('This browser can’t store receipt files.')); return; }
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore(storeName); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Couldn’t open this browser’s file storage.'));
  });
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Couldn’t save the file in this browser.'));
  });
}

export async function deletePreviewReceipts(ids: Set<string>) {
  if (!ids.size) return;
  const db = await openDatabase();
  try {
    const transaction = db.transaction(storeName, 'readwrite');
    const files = transaction.objectStore(storeName);
    for (const id of ids) files.delete(id);
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

/** Device-only receipt storage. Shared mode keeps bytes in the private server store instead. */
export const previewAttachments: AttachmentClient = {
  async upload(_groupId, file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.byteLength || bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error('Each receipt must be 5 MB or smaller.');
    }
    const type = sniffAttachmentType(bytes);
    if (!type) throw new Error('Choose a JPG, PNG, WebP, GIF or PDF file.');
    const id = crypto.randomUUID();
    const name = file.name.replace(/^.*[\\/]/u, '').trim().slice(0, 120) || 'Receipt';
    const db = await openDatabase();
    try {
      await done(db.transaction(storeName, 'readwrite').objectStore(storeName).put(file, id));
    } catch {
      db.close();
      throw new Error('Couldn’t save the file in this browser.');
    }
    db.close();
    return { id, name, type, size: bytes.byteLength };
  },
  async read(id) {
    const db = await openDatabase();
    try {
      const file = await done(db.transaction(storeName, 'readonly').objectStore(storeName).get(id));
      if (!(file instanceof Blob)) throw new Error('This receipt file isn’t available in this browser.');
      return file;
    } finally { db.close(); }
  },
};
