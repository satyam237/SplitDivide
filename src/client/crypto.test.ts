import { describe, expect, it } from 'vitest';
import {
  conversationKey, decryptMessage, encryptMessage, generateKeyPair, safetyCode,
} from './crypto';

describe('chat cryptography', () => {
  it('derives the same conversation key for both participants', async () => {
    const alice = await generateKeyPair();
    const bob = await generateKeyPair();
    const bobKey = await conversationKey(alice, bob.publicKey);
    const aliceKey = await conversationKey(bob, alice.publicKey);
    const encrypted = await encryptMessage(bobKey, 'hello secret', 'aad|1');
    await expect(decryptMessage(aliceKey, encrypted, 'aad|1')).resolves.toBe('hello secret');

    const eve = await generateKeyPair();
    const eveKey = await conversationKey(eve, bob.publicKey);
    await expect(decryptMessage(eveKey, encrypted, 'aad|1')).rejects.toThrow();
  });

  it('authenticates metadata and detects tampered ciphertext', async () => {
    const alice = await generateKeyPair();
    const bob = await generateKeyPair();
    const key = await conversationKey(alice, bob.publicKey);
    const encrypted = await encryptMessage(key, 'private note', 'message|1|me|2026-01-01T00:00:00.000Z');
    await expect(decryptMessage(key, encrypted, 'message|1|me|2026-01-02T00:00:00.000Z')).rejects.toThrow();
    const tampered = { ...encrypted, ciphertext: `${encrypted.ciphertext.slice(0, -4)}AAAA` };
    await expect(decryptMessage(key, tampered, 'message|1|me|2026-01-01T00:00:00.000Z')).rejects.toThrow();
  });

  it('produces an order-independent safety code per pair', async () => {
    const alice = await generateKeyPair();
    const bob = await generateKeyPair();
    const first = await safetyCode(alice.publicKey, bob.publicKey);
    const second = await safetyCode(bob.publicKey, alice.publicKey);
    expect(first).toBe(second);
    expect(first).toMatch(/^\d{4} \d{4} \d{4}$/);
  });
});
