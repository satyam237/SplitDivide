'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import type { SocialClient } from '../../contracts/messaging';
import { socialChangedEvent } from '../../client/social';
import { Sheet } from '../../ui/elements';
import { Form } from '../../ui/form';

const key = 'splitdvide:friend-invite';
const changed = 'splitdvide-friend-invite';
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function subscribe(callback: () => void) {
  window.addEventListener('hashchange', callback);
  window.addEventListener('storage', callback);
  window.addEventListener(changed, callback);
  return () => {
    window.removeEventListener('hashchange', callback);
    window.removeEventListener('storage', callback);
    window.removeEventListener(changed, callback);
  };
}

function snapshot() {
  const hash = new URLSearchParams(location.hash.slice(1)).get('friend');
  if (hash && tokenPattern.test(hash)) {
    // Keep the referral across an auth redirect in this browser tab.
    try { sessionStorage.setItem(key, hash); } catch { /* Storage can be disabled. */ }
    return hash;
  }
  try {
    const saved = sessionStorage.getItem(key);
    return saved && tokenPattern.test(saved) ? saved : null;
  } catch { return null; }
}

export function useFriendInviteLink() {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}

export function clearFriendInviteLink() {
  try { sessionStorage.removeItem(key); } catch { /* Storage can be disabled. */ }
  const params = new URLSearchParams(location.hash.slice(1));
  params.delete('friend');
  const rest = params.toString();
  history.replaceState(history.state, '', location.pathname + location.search + (rest ? '#' + rest : ''));
  window.dispatchEvent(new Event(changed));
  window.dispatchEvent(new Event('hashchange'));
}

export function AcceptFriendInvite({ client, token, joined, alreadyAdded }: {
  client: SocialClient; token: string; joined: () => void; alreadyAdded: () => void;
}) {
  const [check, setCheck] = useState<'ready' | { error: string } | null>(null);
  const [attempt, retry] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void client.friendInviteStatus(token, signal).then(result => {
      if (signal.aborted || snapshot() !== token) return;
      if (result.alreadyAdded) {
        clearFriendInviteLink();
        alreadyAdded();
      } else setCheck('ready');
    }, error => {
      if (!signal.aborted) setCheck({ error: error instanceof Error ? error.message : 'Couldn’t check this invite.' });
    });
    return () => controller.abort();
  }, [client, token, alreadyAdded, attempt]);

  return <Sheet title="Confirm friend invite" close={clearFriendInviteLink} busy={busy}>
    {check === 'ready' ? <Form label="Add friend" submit={async () => {
      setBusy(true);
      try {
        const result = await client.acceptFriend(token);
        if (!result.alreadyAdded) window.dispatchEvent(new Event(socialChangedEvent));
        if (snapshot() !== token) return;
        clearFriendInviteLink();
        if (result.alreadyAdded) alreadyAdded();
        else joined();
      } finally { setBusy(false); }
    }}>
      <p>Add this person as your friend? You’ll be able to see each other’s public profiles, chat and add each other to groups.</p>
      <p className="hint">Only continue if you recognize who sent you this link. Each friend invite works once and expires after 7 days.</p>
    </Form> : <div className="form-body">
      {check ? <>
        <p className="error" role="alert">{check.error}</p>
        <button className="secondary" onClick={() => { setCheck(null); retry(n => n + 1); }}>Check again</button>
      </> : <p role="status">Checking friend invite…</p>}
    </div>}
  </Sheet>;
}
