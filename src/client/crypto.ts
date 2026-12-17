/**
 * Web Crypto primitives for private friend chats.
 *
 * Each conversation uses an AES-256-GCM key derived with ECDH (P-256) and
 * HKDF-SHA-256. Message metadata is authenticated as additional data so a
 * ciphertext cannot be moved to another sender, recipient or message ID.
 */

export type KeyPairJwk = {
  publicKey: JsonWebKey;
  privateKey: JsonWebKey;
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function canEncrypt(): boolean {
  return typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.subtle !== 'undefined';
}

function subtle(): SubtleCrypto {
  if (!canEncrypt()) throw new Error('Secure messaging isn’t available in this browser.');
  return globalThis.crypto.subtle;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function generateKeyPair(): Promise<KeyPairJwk> {
  const api = subtle();
  const pair = await api.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const [publicKey, privateKey] = await Promise.all([
    api.exportKey('jwk', pair.publicKey),
    api.exportKey('jwk', pair.privateKey),
  ]);
  return { publicKey, privateKey };
}

export async function keyFingerprint(publicKey: JsonWebKey): Promise<string> {
  const canonical = JSON.stringify([publicKey.kty ?? '', publicKey.crv ?? '', publicKey.x ?? '', publicKey.y ?? '']);
  const digest = new Uint8Array(await subtle().digest('SHA-256', encoder.encode(canonical)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function derivationContext(publicA: JsonWebKey, publicB: JsonWebKey): Promise<string> {
  const [first, second] = [await keyFingerprint(publicA), await keyFingerprint(publicB)].sort();
  return `splitdvide:dm:v1:${first}:${second}`;
}

/** A short, stable code two people can compare out of band to verify their chat. */
export async function safetyCode(publicA: JsonWebKey, publicB: JsonWebKey): Promise<string> {
  const context = await derivationContext(publicA, publicB);
  const digest = new Uint8Array(await subtle().digest('SHA-256', encoder.encode(context)));
  const digits = Array.from(digest.slice(0, 12), byte => String(byte % 10)).join('');
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ');
}

export async function conversationKey(
  mine: { publicKey: JsonWebKey; privateKey: JsonWebKey | CryptoKey }, peerPublicKey: JsonWebKey,
): Promise<CryptoKey> {
  const api = subtle();
  const privateKey = 'algorithm' in mine.privateKey ? mine.privateKey
    : await api.importKey('jwk', mine.privateKey, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const publicKey = await api.importKey('jwk', peerPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await api.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await api.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const salt = await api.digest('SHA-256', encoder.encode('splitdvide:dm-salt:v1'));
  return api.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(await derivationContext(mine.publicKey, peerPublicKey)) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptMessage(key: CryptoKey, plaintext: string, aad: string): Promise<{ iv: string; ciphertext: string }> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(aad) },
    key,
    encoder.encode(plaintext),
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(encrypted)) };
}

export async function decryptMessage(key: CryptoKey, payload: { iv: string; ciphertext: string }, aad: string): Promise<string> {
  const decrypted = await subtle().decrypt(
    { name: 'AES-GCM', iv: fromBase64(payload.iv), additionalData: encoder.encode(aad) },
    key,
    fromBase64(payload.ciphertext),
  );
  return decoder.decode(decrypted);
}
