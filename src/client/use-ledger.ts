import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { previewClient, storageKey } from './preview';
import { SyncError, type SharedClient } from './shared';
import { useSharedSync } from './use-shared-sync';
import type { Command, Save, WriteRequest } from '../contracts/ledger';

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
  const scheduled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const query = useQuery({ queryKey, queryFn: ({ signal }) => shared ? shared.read(signal) : previewClient.read(),
    retry: false, networkMode: 'always', ...(shared && { refetchOnWindowFocus: false, refetchOnReconnect: false }) });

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
    try {
      const previous = lastAttempt.current;
      const same = previous && (shared ? intent(previous.command) === intent(command)
        : JSON.stringify(previous.command) === JSON.stringify(command));
      const request = same ? previous : { command, operationId: crypto.randomUUID() };
      lastAttempt.current = request;
      await mutation.mutateAsync(request);
      if (command.type === 'createGroup' && active.current) onCreated(request.operationId);
      lastAttempt.current = null;
    } catch (error) {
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
  return { query, save, saving: mutation.isPending, refresh, syncStatus };
}
