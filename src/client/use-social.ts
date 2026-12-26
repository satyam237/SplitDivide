'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SocialState } from '../contracts/social';
import {
  readSocial, socialChangedEvent, socialStorageKey, updateAccountProfile,
  type AccountProfileInput,
} from './social';

/** Keeps the local account profile in sync across components and browser tabs. */
export function useSocialState() {
  const [state, setState] = useState<SocialState | null>(null);
  const [error, setError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setState(await readSocial());
      setError(false);
    } catch {
      setError(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    function load() {
      readSocial().then(state => {
        if (!active) return;
        setState(state);
        setError(false);
      }, () => {
        if (active) setError(true);
      });
    }
    load();
    function onStorage(event: StorageEvent) {
      if (event.key === socialStorageKey || event.key === null) load();
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener(socialChangedEvent, load);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(socialChangedEvent, load);
    };
  }, []);

  const updateAccount = useCallback(async (input: AccountProfileInput) => {
    const next = await updateAccountProfile(input);
    setState(next);
    setError(false);
    return next;
  }, []);

  return { state, error, updateAccount, refresh };
}
