import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { localDate } from '../../domain/dates';
import type { SharedClient } from '../../client/shared';
import type { ScheduleRequest, ScheduleState } from '../../contracts/schedule';
import { preferences, preferencesKey, type Preferences } from './dates';

const changed = 'splitdvide:schedule-changed';
const initial: Preferences = { drafts: [], alerts: false };

function subscribe(refresh: () => void) {
  window.addEventListener(changed, refresh);
  window.addEventListener('storage', refresh);
  return () => {
    window.removeEventListener(changed, refresh);
    window.removeEventListener('storage', refresh);
  };
}

function read(key: string) {
  try { return localStorage.getItem(key); }
  catch { return 'unavailable'; }
}

function decode(value: string | null) {
  if (!value) return initial;
  try { return preferences.parse(JSON.parse(value)); }
  catch { return null; }
}

// Read the newest value on every write, including callbacks after a modal closes.
export function update(key: string, change: (current: Preferences) => Preferences) {
  const current = decode(read(key));
  if (!current) return false;
  try {
    localStorage.setItem(key, JSON.stringify(preferences.parse(change(current))));
    window.dispatchEvent(new Event(changed));
    return true;
  } catch { return false; }
}

export function useServerSchedule(client?: SharedClient, refreshKey = '', poll = true) {
  const [state, setState] = useState<ScheduleState | null>(null);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!client) return;
    const activeClient = client;
    const controller = new AbortController();
    function load() {
      void activeClient.schedule(controller.signal).then(next => {
        if (!controller.signal.aborted) { setState(next); setError(false); }
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    }
    load();
    const timer = poll ? window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 60_000) : undefined;
    window.addEventListener('focus', load);
    return () => {
      controller.abort();
      if (timer !== undefined) window.clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [client, poll, refreshKey, version]);
  const mutate = useCallback(async (request: ScheduleRequest) => {
    if (!client) return false;
    try {
      setState(await client.updateSchedule(request));
      setError(false);
      return true;
    } catch {
      setError(true);
      return false;
    }
  }, [client]);
  const reload = useCallback(() => setVersion(value => value + 1), []);
  return { state, error, mutate, reload };
}

export function useSchedule(accountId?: string) {
  const key = preferencesKey(accountId);
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  const settings = useMemo(() => decode(raw), [raw]);
  const [today, setToday] = useState(localDate);
  useEffect(() => {
    const refresh = () => setToday(localDate());
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return { key, settings, today };
}
