import { z } from 'zod';
import { chatStoreSchema, type ChatEnvelope, type ChatStore } from '../contracts/social';
import { personKey } from '../domain/social';
import {
  canEncrypt, conversationKey, decryptMessage, encryptMessage, generateKeyPair,
  safetyCode, type KeyPairJwk,
} from './crypto';

export const chatKeysStorageKey = 'splitdvide:chat-keys:1';
export const chatsStorageKey = 'splitdvide:chats:1';
export const maxMessageLength = 2000;

const jwkSchema = z.object({
  kty: z.string(),
  crv: z.string().optional(),
  x: z.string().optional(),
  y: z.string().optional(),
  d: z.string().optional(),
});

const keyStoreSchema = z.object({
  self: z.object({ publicKey: jwkSchema, privateKey: jwkSchema }),
  // Only the peer's public key is kept. Their private key is discarded when the
  // preview simulates generating it, mirroring real ECDH key exchange.
  peers: z.record(z.string(), jwkSchema),
});

type StoredKeyStore = z.infer<typeof keyStoreSchema>;
type KeyStore = {
  self: KeyPairJwk | null;
  peers: Record<string, JsonWebKey>;
};

export type ChatMessage = {
  id: string;
  from: 'me' | 'friend';
  sentAt: string;
  text: string;
  verified: boolean;
};

export type Conversation = {
  messages: ChatMessage[];
  safetyCode: string;
};

// Serialize storage read-modify-write cycles so rapid sends cannot overwrite each other.
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = tail.then(task, task);
  tail = run.then(() => undefined, () => undefined);
  return run;
}

function loadKeyStore(): KeyStore {
  const raw = localStorage.getItem(chatKeysStorageKey);
  if (raw === null) return { self: null, peers: {} };
  try {
    const parsed: StoredKeyStore = keyStoreSchema.parse(JSON.parse(raw));
    return { self: parsed.self, peers: parsed.peers };
  } catch {
    return { self: null, peers: {} };
  }
}

function saveKeyStore(store: KeyStore) {
  const payload: StoredKeyStore = {
    self: store.self as StoredKeyStore['self'],
    peers: store.peers as StoredKeyStore['peers'],
  };
  localStorage.setItem(chatKeysStorageKey, JSON.stringify(payload));
}

function loadChats(): ChatStore {
  const raw = localStorage.getItem(chatsStorageKey);
  if (raw === null) return {};
  try {
    return chatStoreSchema.parse(JSON.parse(raw));
  } catch {
    return {};
  }
}

function saveChats(chats: ChatStore) {
  localStorage.setItem(chatsStorageKey, JSON.stringify(chatStoreSchema.parse(chats)));
}

function ensureCrypto() {
  if (!canEncrypt()) throw new Error('Secure messaging isn’t available in this browser.');
}

function aad(envelope: Pick<ChatEnvelope, 'id' | 'sender' | 'sentAt'>) {
  return `splitdvide:dm:v1|${envelope.id}|${envelope.sender}|${envelope.sentAt}`;
}

async function keysFor(friendKey: string): Promise<{ self: KeyPairJwk; peerPublicKey: JsonWebKey }> {
  const store = loadKeyStore();
  let changed = false;
  if (!store.self) {
    store.self = await generateKeyPair();
    changed = true;
  }
  if (!store.peers[friendKey]) {
    const simulatedPeer = await generateKeyPair();
    store.peers[friendKey] = simulatedPeer.publicKey;
    changed = true;
  }
  if (changed) saveKeyStore(store);
  return { self: store.self!, peerPublicKey: store.peers[friendKey] };
}

function normalizeFriend(friendKey: string): string {
  const key = personKey(friendKey);
  if (!key) throw new Error('Choose a friend to message.');
  return key;
}

export async function readConversation(friendKeyInput: string): Promise<Conversation> {
  ensureCrypto();
  const key = normalizeFriend(friendKeyInput);
  return serial(async () => {
    const { self, peerPublicKey } = await keysFor(key);
    const derived = await conversationKey(self, peerPublicKey);
    const code = await safetyCode(self.publicKey, peerPublicKey);
    const envelopes = loadChats()[key] ?? [];
    const messages = await Promise.all(envelopes.map(async envelope => {
      const base = { id: envelope.id, from: envelope.sender, sentAt: envelope.sentAt };
      try {
        return { ...base, text: await decryptMessage(derived, envelope, aad(envelope)), verified: true };
      } catch {
        return { ...base, text: '', verified: false };
      }
    }));
    return { messages, safetyCode: code };
  });
}

export async function sendChatMessage(friendKeyInput: string, text: string): Promise<ChatMessage> {
  ensureCrypto();
  const key = normalizeFriend(friendKeyInput);
  const body = text.trim();
  if (!body) throw new Error('Write a message first.');
  if (body.length > maxMessageLength) throw new Error('Messages can be up to 2,000 characters.');

  return serial(async () => {
    const { self, peerPublicKey } = await keysFor(key);
    const derived = await conversationKey(self, peerPublicKey);
    const sentAt = new Date().toISOString();
    const envelopeBase = { id: crypto.randomUUID(), sender: 'me' as const, sentAt };
    const encrypted = await encryptMessage(derived, body, aad(envelopeBase));
    const envelope: ChatEnvelope = { ...envelopeBase, ...encrypted };
    const chats = loadChats();
    chats[key] = [...(chats[key] ?? []), envelope].slice(-500);
    saveChats(chats);
    return { ...envelopeBase, from: 'me', text: body, verified: true };
  });
}
