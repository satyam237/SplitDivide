import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { LedgerError } from '../../contracts/shared';
import { createSyncHandler } from './handlers';
import { createAttachmentsHandler } from './attachments';

const origin = 'http://127.0.0.1:3000';
const actor = { id: randomUUID(), displayName: 'Owner' };
const token = 'head.payload.signature';
const target = { groupId: 'goa', memberId: 'rahul' };

function setup() {
  const ledger = { profile: 'Owner', groups: [], personal: [] };
  const authenticate = vi.fn(async () => actor);
  const store = {
    read: vi.fn(async () => ledger), write: vi.fn(async () => ledger),
    issue: vi.fn(async () => ({ token: 'a'.repeat(43), expiresAt: '2026-12-01T00:00:00.000Z' })),
    respond: vi.fn(async () => {}), revoke: vi.fn(async () => {}), claim: vi.fn(async () => ledger),
    putAttachment: vi.fn(async () => ({ id: 'file-1', name: 'bill.png', type: 'image/png' as const, size: 8 })),
    getAttachment: vi.fn(async () => ({ meta: { id: 'file-1', name: 'bill.png', type: 'image/png' as const, size: 8 },
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) })),
    deleteAccount: vi.fn(async () => {}),
  };
  const enabled = vi.fn(() => true);
  const deps = { authenticate, store: () => store, enabled };
  return { ledger, store, authenticate, enabled, readWrite: createSyncHandler(deps, 'ledger'),
    invites: createSyncHandler(deps, 'invites'), attachments: createAttachmentsHandler(deps) };
}

function request(body?: unknown, headers: Record<string, string> = {}) {
  return new Request('http://localhost:3000/api/shared/ledger', {
    method: body === undefined ? 'GET' : 'POST', body: JSON.stringify(body),
    headers: { Authorization: `Bearer ${token}`, Host: new URL(origin).host, Origin: origin,
      'X-Splitdvide-Account': actor.id, 'Content-Type': 'application/json', ...headers },
  });
}

describe('shared sync transport', () => {
  it('does not authorize or touch the store when disabled, cross-origin or missing credentials', async () => {
    const { authenticate, enabled, readWrite, invites, store } = setup();
    enabled.mockReturnValueOnce(false);
    expect((await readWrite(request())).status).toBe(404);
    expect((await invites(request({ action: 'issue', ...target }, { Origin: 'https://foreign.test' }))).status).toBe(403);
    expect((await readWrite(request(undefined, { 'Sec-Fetch-Site': 'same-site' }))).status).toBe(403);
    expect((await readWrite(request(undefined, { Authorization: '' }))).status).toBe(401);
    expect(authenticate).not.toHaveBeenCalled();
    expect(store.read).not.toHaveBeenCalled();
  });

  it('keeps responses uncached and refuses to return current-account data to a previous workspace', async () => {
    const { readWrite, ledger, store } = setup();
    const response = await readWrite(request());
    expect(response.headers.get('cache-control')).toContain('private, no-store');
    expect(await response.json()).toEqual(ledger);
    expect(store.read).toHaveBeenCalledWith(actor);
    expect((await readWrite(request(undefined, { 'X-Splitdvide-Account': 'previous' }))).status).toBe(401);
    expect(store.read).toHaveBeenCalledTimes(1);
  });

  it('requires valid, bounded commands and does not return a stale write snapshot', async () => {
    const { readWrite, store } = setup();
    const operationId = randomUUID();
    expect((await readWrite(request({ operationId, command: { type: 'rename', name: 'A'.repeat(33_000) } }))).status).toBe(400);
    expect((await readWrite(request({ operationId, command: { type: 'removeSamples' } }))).status).toBe(400);
    expect(store.write).not.toHaveBeenCalled();
    const update = { operationId, command: { type: 'rename', name: 'New' } };
    expect(await (await readWrite(request({ ...update, account: { id: 'forged' } }))).json()).toEqual({ ok: true });
    expect(store.write).toHaveBeenCalledWith(actor, update);
    store.write.mockRejectedValueOnce(new LedgerError('conflict'));
    expect((await readWrite(request(update))).status).toBe(409);
  });

  it('reports a disabled personal ledger without exposing internals', async () => {
    const { readWrite, store } = setup();
    store.write.mockRejectedValueOnce(new LedgerError('disabled'));
    const response = await readWrite(request({ operationId: randomUUID(), command: {
      type: 'addPersonal', direction: 'lent', person: 'Aman', amount: 100, reason: 'Netflix',
      category: 'Subscription', tag: null, date: '2026-07-01', dueDate: null,
    } }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'disabled' });
  });

  it('accepts only sniffable receipt bytes and serves them with private, sandboxed headers', async () => {
    const { attachments, store } = setup();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const headers = { Authorization: `Bearer ${token}`, Host: new URL(origin).host, Origin: origin,
      'X-Splitdvide-Account': actor.id };
    const upload = (body: BodyInit, extra: Record<string, string> = {}) => attachments(new Request(
      'http://localhost:3000/api/shared/attachments', { method: 'POST', body, headers: { ...headers,
        'X-Splitdvide-Group': 'goa', 'X-Splitdvide-Name': encodeURIComponent('../hotel 1.png'),
        'Content-Type': 'image/png', ...extra } }));

    expect((await upload(png, { Origin: 'https://foreign.test' })).status).toBe(403);
    expect((await upload(png, { Authorization: 'Bearer bad' })).status).toBe(401);
    expect((await upload(new TextEncoder().encode('not an image'), { 'Content-Type': 'image/png' })).status).toBe(400);
    expect((await upload(png, { 'Content-Type': 'application/pdf' })).status).toBe(400);
    expect(store.putAttachment).not.toHaveBeenCalled();

    const created = await upload(png);
    expect(created.status).toBe(201);
    expect(await created.json()).toEqual({ id: 'file-1', name: 'bill.png', type: 'image/png', size: 8 });
    expect(store.putAttachment).toHaveBeenCalledWith(actor, 'goa', { name: 'hotel 1.png', mime: 'image/png', bytes: png });

    const fetched = await attachments(new Request('http://localhost:3000/api/shared/attachments?id=file-1', {
      headers: { Authorization: `Bearer ${token}`, Host: new URL(origin).host, 'X-Splitdvide-Account': actor.id } }));
    expect(fetched.status).toBe(200);
    expect(fetched.headers.get('content-type')).toBe('image/png');
    expect(fetched.headers.get('cache-control')).toContain('private, no-store');
    expect(fetched.headers.get('x-content-type-options')).toBe('nosniff');
    expect(fetched.headers.get('content-disposition')).toContain("filename*=UTF-8''bill.png");
    expect(fetched.headers.get('content-security-policy')).toContain('sandbox');
    expect(new Uint8Array(await fetched.arrayBuffer())).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(store.getAttachment).toHaveBeenCalledWith(actor, 'file-1');
  });

  it('requires explicit invite confirmation and does not expose unexpected store errors', async () => {
    const { invites, store } = setup();
    const claim = { action: 'claim', token: 'x'.repeat(43) };
    expect((await invites(request(claim))).status).toBe(400);
    expect(store.claim).not.toHaveBeenCalled();
    expect(await (await invites(request({ ...claim, confirmed: true }))).json()).toEqual({ ok: true });
    expect(store.claim).toHaveBeenCalledWith(actor, claim.token);
    store.revoke.mockRejectedValueOnce(new Error('private DB connection details'));
    const response = await invites(request({ action: 'revoke', ...target }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ code: 'unavailable' });
  });
});
