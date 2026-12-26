import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { previewClient, storageKey } from './preview';
import { cacheLedger, queueWrite, readCachedLedger, readQueue, replaceQueue } from './offline';
import { SyncError, type SharedClient } from './shared';
import { useSharedSync } from './use-shared-sync';
import type { Command, Ledger, Save, WriteRequest } from '../contracts/ledger';

function intent(command: Command) {
  // A lost response may coincide with a live revision bump. Retry the original
  // operation, not a new expense/payment with an updated revision number.
  return JSON.stringify({ ...command, ...('revision' in command ? { revision: undefined } : {}) });
}

export function useLedger(onCreated: (groupId: string) => void, shared?: SharedClient, provider?: SupabaseClient) {
  const cache = useQueryClient();
  const accountId = shared?.accountId;
  const queryKey = useMemo(() => accountId ? ['shared-ledger', accountId] : ['preview'], [accountId]);
  const lastAttempt = useRef<WriteRequest | null>(null);
  const pending = useRef(false);
  const active = useRef(false);
  const flushing = useRef(false);
  const scheduled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [offline, setOffline] = useState(false);
  const [queued, setQueued] = useState(0);
  const [queueError, setQueueError] = useState('');

  const query = useQuery({ queryKey, queryFn: async ({ signal }) => {
    if (!shared) return previewClient.read();
    try {
      const ledger = await shared.read(signal);
      if (!signal.aborted) {
        setOffline(false);
        // Refresh an open Friends view with the new common groups, rather than
        // waiting for its periodic directory refresh. Bills alone need no lookup.
        const previous = cache.getQueryData<Ledger>(queryKey);
        if (previous && (previous.groups.length !== ledger.groups.length ||
            ledger.groups.some((group, i) => group.id !== previous.groups[i].id))) {
          void cache.invalidateQueries({ queryKey: ['shared-social', shared.accountId] });
        }
        void cacheLedger(shared.accountId, ledger);
      }
      return ledger;
    } catch (error) {
      const offlineNow = typeof navigator !== 'undefined' && navigator.onLine === false;
      if (signal.aborted || !offlineNow || (error instanceof SyncError && error.code !== 'unavailable')) throw error;
      const cached = await readCachedLedger(shared.accountId);
      if (cached) {
        if (!signal.aborted) setOffline(true);
        return cached;
      }
      throw error;
    }
  }, retry: false, networkMode: 'always', ...(shared && { refetchOnWindowFocus: false, refetchOnReconnect: false }) });

  const refresh = useCallback(() => {
    if (!active.current) return;
    // TanStack cancellation discards a late response, even on the initial fetch.
    // Coalesce bursts of hints, but never consume the hint payload as ledger data.
    if (accountId) void cache.cancelQueries({ queryKey, exact: true });
    if (scheduled.current !== undefined) return;
    scheduled.current = setTimeout(() => {
      scheduled.current = undefined;
      if (active.current) void cache.invalidateQueries({ queryKey, exact: true });
    }, accountId ? 40 : 0);
  }, [accountId, cache, queryKey]);

  useEffect(() => {
    active.current = true;
    function refreshLocal(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) refresh();
    }
    if (!accountId) window.addEventListener('storage', refreshLocal);
    return () => {
      active.current = false;
      clearTimeout(scheduled.current);
      scheduled.current = undefined;
      if (!accountId) window.removeEventListener('storage', refreshLocal);
    };
  }, [accountId, refresh]);

  const flushQueue = useCallback(async () => {
    if (!shared || !accountId || flushing.current) return;
    flushing.current = true;
    let wrote = false;
    try {
      let queue = await readQueue(accountId);
      setQueued(queue.length);
      if (!queue.length) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      for (const request of queue) {
        try {
          await shared.write(request);
          queue = queue.slice(1);
          await replaceQueue(accountId, queue);
          setQueued(queue.length);
          wrote = true;
        } catch (error) {
          if (error instanceof SyncError && error.code === 'unavailable') break;
          // A conflict or validation failure cannot succeed by retrying the same request.
          queue = queue.slice(1);
          await replaceQueue(accountId, queue);
          setQueued(queue.length);
          setQueueError(error instanceof Error ? error.message : 'Couldn’t sync a saved change.');
          lastAttempt.current = null;
        }
      }
      if (wrote) { refresh(); setOffline(false); }
    } finally { flushing.current = false; }
  }, [accountId, refresh, shared]);

  useEffect(() => {
    if (!accountId || !shared) return;
    void flushQueue();
    function online() { setOffline(false); void flushQueue(); refresh(); }
    function visible() { if (document.visibilityState === 'visible') void flushQueue(); }
    window.addEventListener('online', online);
    document.addEventListener('visibilitychange', visible);
    const timer = window.setInterval(() => { if (navigator.onLine) void flushQueue(); }, 15_000);
    return () => {
      window.removeEventListener('online', online);
      document.removeEventListener('visibilitychange', visible);
      window.clearInterval(timer);
    };
  }, [accountId, flushQueue, refresh, shared]);

  const syncStatus = useSharedSync(provider, accountId, refresh, query.isError);
  const mutation = useMutation({
    mutationFn: async (request: WriteRequest) => {
      if (shared) { await shared.write(request); return; }
      return previewClient.write(request);
    }, networkMode: 'always',
    onSuccess(data) {
      if (!active.current) return;
      if (data) cache.setQueryData(queryKey, data);
      else refresh();
    },
    onError: refresh,
  });

  const save: Save = async command => {
    if (pending.current) throw new Error('A change is still saving.');
    pending.current = true;
    let request: WriteRequest | null = null;
    try {
      const previous = lastAttempt.current;
      const same = previous && (shared ? intent(previous.command) === intent(command)
        : JSON.stringify(previous.command) === JSON.stringify(command));
      request = same ? previous : { command, operationId: crypto.randomUUID() };
      lastAttempt.current = request;
      await mutation.mutateAsync(request);
      if (command.type === 'createGroup' && active.current) onCreated(request.operationId);
      lastAttempt.current = null;
    } catch (error) {
      if (shared && accountId && request && error instanceof SyncError && error.code === 'unavailable' &&
          typeof navigator !== 'undefined' && navigator.onLine === false) {
        // Never schedule destructive actions or privilege changes for a later reconnect.
        if (command.type === 'deleteGroup' || command.type === 'setMemberAccess') {
          lastAttempt.current = null;
          throw new Error('Reconnect before deleting a group or changing permissions.');
        }
        const stored = await queueWrite(accountId, request);
        if (stored) {
          setQueued(value => value + 1);
          setOffline(true);
          setQueueError('');
          lastAttempt.current = null;
          return;
        }
      }
      if (error instanceof SyncError && error.code !== 'unavailable') lastAttempt.current = null;
      if (error instanceof SyncError && error.code === 'conflict' &&
          (command.type === 'revisePersonal' || command.type === 'deletePersonal' || command.type === 'settlePersonal')) {
        throw new Error('This record changed on another device. Close and reopen it to review the latest version.');
      }
      throw error;
    } finally {
      pending.current = false;
    }
  };
  return { query, save, saving: mutation.isPending, refresh, syncStatus, offline, pending: queued, queueError, flushQueue }; 
}
