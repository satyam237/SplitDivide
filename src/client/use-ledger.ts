import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { previewClient, storageKey } from './preview';
import type { Save, WriteRequest } from '../contracts/ledger';

const queryKey = ['preview'] as const;

export function useLedger(onCreated: (groupId: string) => void) {
  const cache = useQueryClient();
  const lastAttempt = useRef<WriteRequest | null>(null);
  const pending = useRef(false);
  const query = useQuery({ queryKey, queryFn: previewClient.read, retry: false, networkMode: 'always' });
  const mutation = useMutation({
    mutationFn: previewClient.write, networkMode: 'always',
    onSuccess(data) { cache.setQueryData(queryKey, data); },
    onError() { void cache.invalidateQueries({ queryKey }); },
  });
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) void cache.invalidateQueries({ queryKey });
    }
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [cache]);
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
