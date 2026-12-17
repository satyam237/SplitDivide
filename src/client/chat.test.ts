import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatStoreSchema } from '../contracts/social';
import {
  chatKeysStorageKey, chatsStorageKey, readConversation, sendChatMessage,
} from './chat';

let storage: Map<string, string>;

beforeEach(() => {
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value); },
  });
  vi.stubGlobal('navigator', {});
});

afterEach(() => vi.unstubAllGlobals());

describe('encrypted friend chat store', () => {
  it('persists only ciphertext and decrypts messages for the right friend', async () => {
    const secret = 'Meet at the marina at 7 — don’t tell anyone.';
    const sent = await sendChatMessage('Rahul', secret);
    expect(sent).toMatchObject({ from: 'me', text: secret, verified: true });

    const rawChats = storage.get(chatsStorageKey) ?? '';
    const rawKeys = storage.get(chatKeysStorageKey) ?? '';
    expect(rawChats).not.toContain('marina');
    expect(rawChats).not.toContain(secret);
    expect(rawKeys).not.toContain('marina');
    expect(chatStoreSchema.parse(JSON.parse(rawChats)).rahul).toHaveLength(1);

    const conversation = await readConversation('  rahul ');
    expect(conversation.messages).toHaveLength(1);
    expect(conversation.messages[0]).toMatchObject({ text: secret, verified: true });
    expect(conversation.safetyCode).toMatch(/^\d{4} \d{4} \d{4}$/);
    // Keys stay on this device; only one private key is stored and no peer private key.
    const keys = JSON.parse(rawKeys);
    expect(Object.keys(keys.peers)).toEqual(['rahul']);
    expect(keys.peers.rahul.d).toBeUndefined();
  });

  it('keeps conversations isolated and flags ciphertext moved to another friend', async () => {
    await sendChatMessage('rahul', 'for Rahul only');
    expect((await readConversation('priya')).messages).toEqual([]);

    const chats = chatStoreSchema.parse(JSON.parse(storage.get(chatsStorageKey)!));
    chats.priya = chats.rahul;
    storage.set(chatsStorageKey, JSON.stringify(chats));
    const priya = await readConversation('priya');
    expect(priya.messages).toHaveLength(1);
    expect(priya.messages[0]).toMatchObject({ verified: false, text: '' });
    expect(JSON.stringify(priya)).not.toContain('for Rahul only');
  });

  it('flags tampered ciphertext and preserves valid messages', async () => {
    await sendChatMessage('rahul', 'first message');
    await sendChatMessage('rahul', 'second message');
    const chats = chatStoreSchema.parse(JSON.parse(storage.get(chatsStorageKey)!));
    const ciphertext = chats.rahul[0].ciphertext;
    chats.rahul[0].ciphertext = `${ciphertext.slice(0, -4)}AAAA`;
    storage.set(chatsStorageKey, JSON.stringify(chats));

    const conversation = await readConversation('rahul');
    expect(conversation.messages.map(message => message.verified)).toEqual([false, true]);
    expect(conversation.messages[1].text).toBe('second message');
  });

  it('rejects empty and oversized messages without writing them', async () => {
    await expect(sendChatMessage('rahul', '   ')).rejects.toThrow('Write a message first.');
    await expect(sendChatMessage('rahul', 'x'.repeat(2001))).rejects.toThrow('2,000 characters');
    expect(storage.get(chatsStorageKey)).toBeUndefined();
  });
});
