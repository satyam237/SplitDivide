'use client';

import { useState, useSyncExternalStore } from 'react';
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

export function AcceptFriendInvite({ client, token, joined }: {
  client: SocialClient; token: string; joined: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return <Sheet title="Confirm friend invite" close={clearFriendInviteLink} busy={busy}>
    <Form label="Add friend" submit={async () => {
      setBusy(true);
      try {
        await client.acceptFriend(token);
        window.dispatchEvent(new Event(socialChangedEvent));
        clearFriendInviteLink();
        joined();
      } finally { setBusy(false); }
    }}>
      <p>Add this person as your friend? You’ll be able to see their public profile and chat with them.</p>
      <p className="hint">Only continue if you recognize who sent you this link. Each friend invite works once and expires after 7 days.</p>
    </Form>
  </Sheet>;
}
