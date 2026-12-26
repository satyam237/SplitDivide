import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSharedClient } from './shared';

const client = () => createSharedClient('account-1', () => 'token', () => {});

afterEach(() => vi.unstubAllGlobals());

describe('shared client errors', () => {
  it('surfaces a disabled personal ledger from the 503 body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'disabled' }), { status: 503 })));
    await expect(client().write({ operationId: crypto.randomUUID(), command: {
      type: 'addPersonal', direction: 'lent', person: 'Aman', amount: 100, reason: 'Netflix',
      category: 'Subscription', tag: null, date: '2026-07-01', dueDate: null,
    } })).rejects.toMatchObject({ code: 'disabled',
      message: 'This feature isn’t enabled on this server yet.' });
  });

  it('keeps ordinary server failures retryable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ code: 'unavailable' }), { status: 503 })));
    await expect(client().read(new AbortController().signal))
      .rejects.toMatchObject({ code: 'unavailable' });
  });
});
