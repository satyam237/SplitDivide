import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { LedgerError } from '../../contracts/shared';
import { createSocialHandler } from './handlers';

const account = { id: randomUUID(), displayName: 'Riya' };
const origin = 'https://split.test';
function post(data: unknown, overrides: Record<string, string> = {}) {
  return new Request(origin + '/api/shared/social', {
    method: 'POST', headers: { Origin: origin, Authorization: 'Bearer a.b.c',
      'X-Splitdvide-Account': account.id, 'Content-Type': 'application/json', ...overrides },
    body: JSON.stringify(data),
  });
}

it('keeps social data behind a live same-account session and never accepts a forged identity', async () => {
  const social = vi.fn(async () => ({ ok: true as const }));
  const handle = createSocialHandler({ enabled: () => true, authenticate: async () => account, social });
  const input = { type: 'conversation', peerId: randomUUID() };
  expect((await handle(post(input, { Origin: 'https://other.test' }))).status).toBe(403);
  expect((await handle(post(input, { 'X-Splitdvide-Account': randomUUID() }))).status).toBe(401);
  expect((await handle(post({ ...input, senderId: randomUUID() }))).status).toBe(400);
  expect((await handle(post({ type: 'send', message: 'plaintext', peerId: randomUUID() }))).status).toBe(400);
  expect((await handle(post({ type: 'register', device: { id: randomUUID(), publicKey: {
    kty: 'EC', crv: 'P-256', x: 'a'.repeat(43), y: 'b'.repeat(43), d: 'private',
  } } }))).status).toBe(400);
  expect(social).not.toHaveBeenCalled();
  social.mockRejectedValueOnce(new LedgerError('forbidden'));
  const denied = await handle(post(input));
  expect(denied.status).toBe(403);
  expect(denied.headers.get('cache-control')).toContain('private, no-store');
  expect(social).toHaveBeenCalledWith(account, input);
  social.mockRejectedValueOnce(new Error('private database details'));
  const failed = await handle(post(input));
  expect(failed.status).toBe(503);
  expect(await failed.json()).toEqual({ code: 'unavailable' });
});
