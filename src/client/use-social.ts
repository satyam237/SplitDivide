'use client';

import { useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Directory, FriendAction, SocialClient } from '../contracts/messaging';
import type { AccountProfile, SocialState } from '../contracts/social';
import { socialChangedEvent, socialSource, socialStorageKey } from './social';

/** A signed-in workspace gets its own QueryClient, cleared on sign-out. */
export function useSocialState(client?: SocialClient) {
  const cache = useQueryClient();
  const key = useMemo(() => client ? ['shared-social', client.accountId] : ['preview-social'], [client]);
  const source = socialSource(client);
  const query = useQuery<Directory | SocialState>({
    queryKey: key,
    queryFn: async ({ signal }) => source.directory(signal),
    retry: false, gcTime: 0, networkMode: 'always',
    refetchInterval: client ? 15_000 : false,
  });

  useEffect(() => {
    function load() {
      void cache.invalidateQueries({ queryKey: key, exact: true });
    }
    function onStorage(event: StorageEvent) {
      if (!client && (event.key === socialStorageKey || event.key === null)) load();
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(socialChangedEvent, load);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(socialChangedEvent, load);
    };
  }, [cache, client, key]);

  async function replace(next: Directory | SocialState) {
    // A read that started before this write must not undo the new visibility.
    await cache.cancelQueries({ queryKey: key, exact: true });
    if (cache.getQueryState(key)) cache.setQueryData(key, next);
  }

  async function updateAccount(input: AccountProfile) {
    await replace(await source.profile(input));
  }

  async function requestFriend(peerId: string, action: FriendAction) {
    if (client) await replace(await client.friendRequest(peerId, action));
  }

  return { state: query.data, error: query.isError, updateAccount, requestFriend, refresh: query.refetch };
}
