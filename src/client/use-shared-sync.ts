import { useEffect, useState } from 'react';
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { accountTopic, ledgerHint } from '../contracts/sync';

export const recoveryInterval = 15_000;
const leaving = new WeakMap<SupabaseClient, Promise<unknown>>();
function leave(client: SupabaseClient, channel: RealtimeChannel) {
  leaving.set(client, Promise.all([leaving.get(client), client.removeChannel(channel).catch(() => {})]));
}

export function useSharedSync(client: SupabaseClient | undefined, accountId: string | undefined,
  refresh: () => void, refreshFailed: boolean) {
  const [status, setStatus] = useState<'connecting' | 'live' | 'failed'>('connecting');

  useEffect(() => {
    if (!client || !accountId) return;
    const supabase = client;
    const topic = accountTopic(accountId);
    let active = true;
    let channel: RealtimeChannel | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;

    function fail(current?: RealtimeChannel) {
      if (!active || channel !== current || retry) return;
      setStatus('failed');
      channel = undefined;
      if (current) leave(supabase, current);
      retry = setTimeout(() => {
        retry = undefined;
        void connect();
      }, Math.min(30_000, 1_000 * 2 ** Math.min(attempts++, 5)));
    }

    async function connect() {
      try {
        await leaving.get(supabase);
        await supabase.realtime.setAuth();
        if (!active) return;
        const current = supabase.channel(topic, { config: { private: true } });
        channel = current;
        current.on('broadcast', { event: ledgerHint }, () => {
          if (active && channel === current) refresh();
        }).subscribe(state => {
          if (!active || channel !== current) return;
          if (state === 'SUBSCRIBED') {
            attempts = 0;
            setStatus('live');
            refresh(); // Catch writes during initial join or a lost connection.
          } else if (state === 'CLOSED') fail(current);
          else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
            setStatus('failed'); // SDK rejoins errored/timed-out channels itself.
          }
        });
      } catch { fail(channel); }
    }

    function catchUp() {
      if (document.visibilityState === 'visible' && navigator.onLine) refresh();
    }
    void connect();
    window.addEventListener('online', catchUp);
    window.addEventListener('focus', catchUp);
    document.addEventListener('visibilitychange', catchUp);
    return () => {
      active = false;
      clearTimeout(retry);
      if (channel) leave(supabase, channel);
      window.removeEventListener('online', catchUp);
      window.removeEventListener('focus', catchUp);
      document.removeEventListener('visibilitychange', catchUp);
    };
  }, [client, accountId, refresh]);

  useEffect(() => {
    if (!client || (status !== 'failed' && !refreshFailed)) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) refresh();
    }, recoveryInterval);
    return () => window.clearInterval(timer);
  }, [client, status, refreshFailed, refresh]);

  return status;
}
