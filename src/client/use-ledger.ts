import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { previewClient, storageKey } from './preview';
import { shared, sharedClient, SignedOut } from './shared';
import type { Save, WriteRequest } from '../contracts/ledger';

const queryKey = [shared ? 'shared' : 'preview'] as const;
const client = shared ? sharedClient : previewClient;

export function useLedger(onCreated: (groupId: string) => void) {
  const cache = useQueryClient();
  const lastAttempt = useRef<WriteRequest | null>(null);
  const pending = useRef(false);
  const query = useQuery({
    queryKey, queryFn: client.read, retry: false, networkMode: 'always',
    // Recovery for interrupted streams or proxies that buffer events.
    refetchInterval: state => shared && !(state.state.error instanceof SignedOut) ? 30_000 : false,
  });
  const mutation = useMutation({
    mutationFn: client.write, networkMode: 'always',
    async onSuccess(data) {
      await cache.cancelQueries({ queryKey });
      cache.setQueryData(queryKey, data);
      // A shared retry returns its original snapshot, which may predate another edit.
      if (shared) void cache.invalidateQueries({ queryKey });
    },
    onError() { void cache.invalidateQueries({ queryKey }); },
  });
  const membership = query.isSuccess ? query.data.groups.map(g => g.id).join(',') : '';
  useEffect(() => {
    if (shared) {
      if (!membership || typeof EventSource === 'undefined') return;
      const updates = new EventSource('/api/ledger/updates');
      updates.onmessage = () => { void cache.invalidateQueries({ queryKey }); };
      return () => updates.close();
    }
    function refresh(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) void cache.invalidateQueries({ queryKey });
    }
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [cache, membership]);
  const save: Save = async command => {
    if (pending.current) throw new Error('A change is still saving.');
    pending.current = true;
    try {
      const previous = lastAttempt.current;
      const request = previous && JSON.stringify(previous.command) === JSON.stringify(command)
        ? previous : { command, operationId: crypto.randomUUID() };
      lastAttempt.current = request;
      await mutation.mutateAsync(request);
      if (command.type === 'createGroup') onCreated(request.operationId);
      lastAttempt.current = null;
    } finally {
      pending.current = false;
    }
  };
  return { query, save, saving: mutation.isPending };
}
