import { z } from 'zod';
import { attachmentMetaSchema, MAX_ATTACHMENT_BYTES, type AttachmentClient, type AttachmentMeta } from '../contracts/attachments';
import { ledgerSchema, type WriteRequest } from '../contracts/ledger';
import type { InviteTarget } from '../contracts/shared';
import { issuedInvite, syncAck, type InvitationResponse } from '../contracts/sync';
import { conversationSchema, directorySchema, friendInviteSchema, friendInviteStatusSchema, peopleSchema, type SocialClient } from '../contracts/messaging';
import { scheduleStateSchema, type ScheduleRequest, type ScheduleState } from '../contracts/schedule';

const messages = {
  unauthorized: 'Your session changed or expired. Please sign in again.',
  forbidden: 'You don’t have access, or this invite is no longer valid.',
  conflict: 'This group changed. Review the latest details before trying again.',
  invalid: 'Check the details and try again.',
  disabled: 'This feature isn’t enabled on this server yet.',
  shared: 'Leave shared groups before deleting your account.',
  limited: 'Too many attempts. Please wait a moment and try again.',
  unavailable: 'Couldn’t reach shared sync. Please try again.',
};

export class SyncError extends Error {
  constructor(public readonly code: keyof typeof messages) { super(messages[code]); }
}

export function createSharedClient(accountId: string, token: () => string | null, onUnauthorized: () => void) {
  function authToken() {
    const accessToken = token();
    if (!accessToken) throw new SyncError('unauthorized');
    return accessToken;
  }

  async function failure(response: Response, accessToken: string) {
    // A late failure from a superseded token/workspace must not sign out the current one.
    if (response.status === 401) {
      if (token() === accessToken) onUnauthorized();
      throw new SyncError('unauthorized');
    }
    if (response.status === 400) throw new SyncError('invalid');
    if (response.status === 403) throw new SyncError('forbidden');
    if (response.status === 429) throw new SyncError('limited');
    if (response.status === 409) {
      const body = await response.json().catch(() => undefined) as { code?: string } | undefined;
      throw new SyncError(body?.code === 'shared' ? 'shared' : 'conflict');
    }
    if (response.status === 503) {
      const body = await response.json().catch(() => undefined) as { code?: string } | undefined;
      if (body?.code === 'disabled') throw new SyncError('disabled');
    }
    throw new SyncError('unavailable');
  }

  async function send<T>(route: 'ledger' | 'invites' | 'social' | 'schedule', schema: z.ZodType<T>, input?: object, signal?: AbortSignal): Promise<T> {
    const accessToken = authToken();
    const timeout = AbortSignal.timeout(12_000);
    let response: Response;
    try {
      response = await fetch(`/api/shared/${route}`, {
        method: input ? 'POST' : 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: { Authorization: `Bearer ${accessToken}`, 'X-Splitdvide-Account': accountId,
          ...(input ? { 'Content-Type': 'application/json' } : {}) },
        body: input ? JSON.stringify(input) : undefined,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new SyncError('unavailable');
    }
    if (signal?.aborted || !token()) throw new SyncError('unauthorized');
    if (!response.ok) await failure(response, accessToken);
    let data: T;
    try { data = schema.parse(await response.json()); }
    catch { throw new SyncError('unavailable'); }
    if (signal?.aborted || !token()) throw new SyncError('unauthorized');
    return data;
  }

  const attachments: AttachmentClient = {
    async upload(groupId, file) {
      if (!file.size || file.size > MAX_ATTACHMENT_BYTES) throw new Error('Each receipt must be 5 MB or smaller.');
      const accessToken = authToken();
      let response: Response;
      try {
        response = await fetch('/api/shared/attachments', {
          method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
          signal: AbortSignal.timeout(60_000),
          headers: { Authorization: `Bearer ${accessToken}`, 'X-Splitdvide-Account': accountId,
            'X-Splitdvide-Group': groupId, 'X-Splitdvide-Name': encodeURIComponent(file.name.slice(0, 160)),
            'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
      } catch { throw new SyncError('unavailable'); }
      if (!token()) throw new SyncError('unauthorized');
      if (!response.ok) await failure(response, accessToken);
      try { return asAttachment(await response.json()); }
      catch { throw new SyncError('unavailable'); }
    },
    async read(id) {
      const accessToken = authToken();
      let response: Response;
      try {
        response = await fetch(`/api/shared/attachments?id=${encodeURIComponent(id)}`, {
          method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error',
          signal: AbortSignal.timeout(30_000),
          headers: { Authorization: `Bearer ${accessToken}`, 'X-Splitdvide-Account': accountId },
        });
      } catch { throw new SyncError('unavailable'); }
      if (!token()) throw new SyncError('unauthorized');
      if (!response.ok) await failure(response, accessToken);
      return response.blob();
    },
  };

  const social: SocialClient = {
    accountId,
    directory: signal => send('social', directorySchema, { type: 'directory' }, signal),
    searchPeople: (query, signal) => send('social', peopleSchema, { type: 'searchPeople', query }, signal),
    friendRequest: (peerId, action) => send('social', directorySchema, { type: 'friendRequest', peerId, action }),
    profile: account => send('social', directorySchema, { type: 'profile', account }),
    register: async device => { await send('social', syncAck, { type: 'register', device }); },
    conversation: (peerId, signal) => send('social', conversationSchema, { type: 'conversation', peerId }, signal),
    send: async (peerId, message) => { await send('social', syncAck, { type: 'send', peerId, message }); },
    friendInvite: () => send('social', friendInviteSchema, { type: 'friendInvite' }),
    friendInviteStatus: (token, signal) => send('social', friendInviteStatusSchema, { type: 'friendInviteStatus', token }, signal),
    acceptFriend: token => send('social', friendInviteStatusSchema, { type: 'acceptFriend', token }),
  };

  async function schedule(signal?: AbortSignal): Promise<ScheduleState> {
    return send('schedule', scheduleStateSchema, undefined, signal);
  }
  async function updateSchedule(request: ScheduleRequest): Promise<ScheduleState> {
    return send('schedule', scheduleStateSchema, request);
  }

  async function deleteAccount() {
    const accessToken = authToken();
    let response: Response;
    try {
      response = await fetch('/api/shared/account', {
        method: 'DELETE', credentials: 'omit', cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(12_000),
        headers: { Authorization: `Bearer ${accessToken}`, 'X-Splitdvide-Account': accountId },
      });
    } catch { throw new SyncError('unavailable'); }
    if (!token()) throw new SyncError('unauthorized');
    if (!response.ok) await failure(response, accessToken);
  }

  return {
    accountId,
    social,
    schedule,
    updateSchedule,
    deleteAccount,
    attachments,
    read: (signal: AbortSignal) => send('ledger', ledgerSchema, undefined, signal),
    write: (request: WriteRequest) => send('ledger', syncAck, request),
    issue: (target: InviteTarget) => send('invites', issuedInvite, { action: 'issue', ...target }),
    revoke: (target: InviteTarget) => send('invites', syncAck, { action: 'revoke', ...target }),
    respond: (id: string, decision: InvitationResponse['decision']) => send('invites', syncAck, { action: 'respond', id, decision }),
    claim: (token: string) => send('invites', syncAck, { action: 'claim', token, confirmed: true }),
  };
}

function asAttachment(value: unknown): AttachmentMeta {
  return attachmentMetaSchema.parse(value);
}

export type SharedClient = ReturnType<typeof createSharedClient>;
