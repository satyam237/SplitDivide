import { requestSchema } from '../../contracts/ledger';
import { LedgerError, type Account, type SharedStore } from '../../contracts/shared';
import { inviteRequest } from '../../contracts/sync';
import { socialRequestSchema, type SocialRequest, type SocialResponse } from '../../contracts/messaging';
import { scheduleRequestSchema, type ScheduleRequest, type ScheduleState } from '../../contracts/schedule';

const statuses = { forbidden: 403, conflict: 409, invalid: 400, unavailable: 503, disabled: 503, shared: 409, limited: 429 } as const;
const ack = { ok: true };

export type SyncDeps = {
  enabled: () => boolean;
  authenticate: (token: string) => Promise<Account | null>;
  store: () => SharedStore;
};

export function syncResponse(data: unknown, status = 200) {
  return Response.json(data, { status, headers: {
    'Cache-Control': 'private, no-store, max-age=0', Vary: 'Authorization',
    'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  } });
}

async function jsonBody(request: Request, limit = 32_768): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new LedgerError('invalid');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new LedgerError('invalid');
  try {
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      size += value.byteLength;
      if (size > limit) throw new LedgerError('invalid');
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    void reader.cancel().catch(() => {});
    throw new LedgerError('invalid');
  }
}

/** Same-origin, bearer and account checks shared by every private sync route. */
export async function authenticateSync(deps: Pick<SyncDeps, 'enabled' | 'authenticate'>, request: Request): Promise<Account | Response> {
  if (!deps.enabled()) return syncResponse({ code: 'not_found' }, 404);
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const url = new URL(request.url);
  // Next can normalize Request.url to its internal hostname. Compare the
  // actual browser-facing Host, never a client-supplied X-Forwarded-Host.
  const host = request.headers.get('host') ?? url.host;
  const expectedOrigin = /^[\w.:[\]-]+$/.test(host) ? new URL(`${url.protocol}//${host}`).origin : null;
  if (!expectedOrigin || (site && site !== 'same-origin') || (origin && origin !== expectedOrigin) ||
      (request.method !== 'GET' && !origin)) return syncResponse({ code: 'forbidden' }, 403);
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!token || token.length > 8192) return syncResponse({ code: 'unauthorized' }, 401);
  const account = await deps.authenticate(token);
  // A browser switching accounts must never submit a draft or cache a response under the wrong identity.
  if (!account || request.headers.get('x-splitdvide-account') !== account.id) {
    return syncResponse({ code: 'unauthorized' }, 401);
  }
  return account;
}

export function createSocialHandler(deps: Pick<SyncDeps, 'enabled' | 'authenticate'> & {
  social: (account: Account, request: SocialRequest) => Promise<SocialResponse>;
}) {
  return async (request: Request) => {
    try {
      const account = await authenticateSync(deps, request);
      if (account instanceof Response) return account;
      // At most 24 device copies of a 2,000-character Unicode message.
      const input = socialRequestSchema.safeParse(await jsonBody(request, 204_800));
      if (!input.success) throw new LedgerError('invalid');
      return syncResponse(await deps.social(account, input.data));
    } catch (error) {
      const code = error instanceof LedgerError ? error.code : 'unavailable';
      return syncResponse({ code }, statuses[code]);
    }
  };
}

export function createScheduleHandler(deps: Pick<SyncDeps, 'enabled' | 'authenticate'> & {
  schedule: {
    read: (account: Account) => Promise<ScheduleState>;
    write: (account: Account, input: ScheduleRequest) => Promise<ScheduleState>;
  };
}) {
  return async (request: Request) => {
    try {
      const account = await authenticateSync(deps, request);
      if (account instanceof Response) return account;
      if (request.method === 'GET') return syncResponse(await deps.schedule.read(account));
      if (request.method !== 'POST') throw new LedgerError('invalid');
      const input = scheduleRequestSchema.safeParse(await jsonBody(request));
      if (!input.success) throw new LedgerError('invalid');
      return syncResponse(await deps.schedule.write(account, input.data));
    } catch (error) {
      const code = error instanceof LedgerError ? error.code : 'unavailable';
      return syncResponse({ code }, statuses[code]);
    }
  };
}

export function createAccountHandler(deps: SyncDeps & { deleteAuth: (id: string) => Promise<void> }) {
  return async (request: Request) => {
    try {
      const account = await authenticateSync(deps, request);
      if (account instanceof Response) return account;
      if (request.method !== 'DELETE') throw new LedgerError('invalid');
      await deps.store().deleteAccount(account);
      await deps.deleteAuth(account.id);
      return syncResponse(ack);
    } catch (error) {
      const code = error instanceof LedgerError ? error.code : 'unavailable';
      return syncResponse({ code }, statuses[code]);
    }
  };
}

export function createSyncHandler(deps: SyncDeps, target: 'ledger' | 'invites') {
  return async (request: Request) => {
    try {
      const account = await authenticateSync(deps, request);
      if (account instanceof Response) return account;
      const store = deps.store();
      if (target === 'ledger' && request.method === 'GET') return syncResponse(await store.read(account));
      const body = await jsonBody(request);
      if (target === 'ledger') {
        const input = requestSchema.safeParse(body);
        if (!input.success || input.data.command.type === 'removeSamples') throw new LedgerError('invalid');
        await store.write(account, input.data);
        // Replays can return an older committed snapshot. Only a fresh authorized GET updates the client cache.
        return syncResponse(ack);
      }
      const input = inviteRequest.safeParse(body);
      if (!input.success) throw new LedgerError('invalid');
      const invite = input.data;
      if (invite.action === 'issue') return syncResponse(await store.issue(account, invite));
      if (invite.action === 'respond') await store.respond(account, invite);
      else if (invite.action === 'revoke') await store.revoke(account, invite);
      else await store.claim(account, invite.token);
      return syncResponse(ack);
    } catch (error) {
      const code = error instanceof LedgerError ? error.code : 'unavailable';
      return syncResponse({ code }, statuses[code]);
    }
  };
}
