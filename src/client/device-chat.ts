import type { Conversation, OutboundMessage, SocialClient, SocialDevice } from '../contracts/messaging';
import { canEncrypt, conversationKey, decryptMessage, encryptMessage } from './crypto';

type LocalDevice = { device: SocialDevice; privateKey: CryptoKey };
export type ChatLine = { id: string; mine: boolean; sentAt: string; text: string | null };

export async function generateDevice(): Promise<LocalDevice> {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const { x, y } = await crypto.subtle.exportKey('jwk', keys.publicKey);
  if (!x || !y) throw new Error('Couldn’t create an encryption key.');
  return {
    device: { id: crypto.randomUUID(), publicKey: { kty: 'EC', crv: 'P-256', x, y } },
    privateKey: keys.privateKey,
  };
}

async function localDevice(accountId: string): Promise<LocalDevice> {
  if (!canEncrypt() || typeof indexedDB === 'undefined') throw new Error('Secure storage unavailable.');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('splitdvide-device-keys', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('accounts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    // Generate outside the transaction. Serialize the read + insert so a second
    // tab registering at the same time uses the winning key, never a replacement.
    const candidate = await generateDevice();
    return await new Promise<LocalDevice>((resolve, reject) => {
      const tx = db.transaction('accounts', 'readwrite');
      const store = tx.objectStore('accounts');
      const request = store.get(accountId);
      request.onsuccess = () => {
        if (!request.result) store.add(candidate, accountId);
      };
      tx.oncomplete = () => resolve(request.result ?? candidate);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

// Scope to one authenticated workspace and forget failed attempts for reconnect.
const registrations = new WeakMap<SocialClient, Promise<LocalDevice>>();
export function registerDevice(client: SocialClient): Promise<LocalDevice> {
  const pending = registrations.get(client);
  if (pending) return pending;
  const registration = localDevice(client.accountId).then(async local => {
    await client.register(local.device);
    return local;
  }).catch(error => {
    registrations.delete(client);
    throw error;
  });
  registrations.set(client, registration);
  return registration;
}

function binding(senderId: string, recipientId: string, packet: Pick<OutboundMessage, 'id' | 'senderDeviceId'>, deviceId: string) {
  return JSON.stringify(['splitdvide:shared-dm:v1', senderId, recipientId, packet.senderDeviceId, deviceId, packet.id]);
}

function derive(local: LocalDevice, remote: SocialDevice) {
  return conversationKey({ publicKey: local.device.publicKey, privateKey: local.privateKey }, remote.publicKey);
}

export async function sealMessage(local: LocalDevice, view: Conversation, text: string): Promise<OutboundMessage> {
  const body = text.trim();
  if (!body || body.length > 2000) throw new Error('Messages must contain 1–2,000 characters.');
  const sender = view.ownDevices.find(item => item.id === local.device.id);
  if (!sender || sender.publicKey.x !== local.device.publicKey.x || sender.publicKey.y !== local.device.publicKey.y ||
      view.selfId === view.peerId || !view.peerDevices.length) throw new Error('Chat devices unavailable.');
  const packet = { id: crypto.randomUUID(), senderDeviceId: local.device.id };
  const copies = await Promise.all([...view.ownDevices, ...view.peerDevices].map(async device => ({
    deviceId: device.id,
    ...await encryptMessage(await derive(local, device), body, binding(view.selfId, view.peerId, packet, device.id)),
  })));
  return { ...packet, copies };
}

export function openMessages(local: LocalDevice, view: Conversation): Promise<ChatLine[]> {
  const keys = new Map<string, Promise<CryptoKey>>();
  return Promise.all(view.messages.map(async message => {
    const { id, senderId, senderDeviceId, sentAt } = message;
    const mine = senderId === view.selfId;
    const line = { id, mine, sentAt };
    const device = (mine ? view.ownDevices : view.peerDevices).find(item => item.id === senderDeviceId);
    const copy = message.copies.find(item => item.deviceId === local.device.id);
    if (!device || !copy || (!mine && senderId !== view.peerId)) return { ...line, text: null };
    try {
      const key = keys.get(device.id) ?? derive(local, device);
      keys.set(device.id, key);
      const aad = binding(senderId, mine ? view.peerId : view.selfId, message, local.device.id);
      return { ...line, text: await decryptMessage(await key, copy, aad) };
    } catch {
      // Tampering and pre-registration history must not hide readable neighbors.
      return { ...line, text: null };
    }
  }));
}
