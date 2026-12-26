import { useState } from 'react';
import { UserPlus } from 'lucide-react';
import type { FriendAction, SocialPeer } from '../../contracts/messaging';

export function FriendActions({ peer, name, request }: {
  peer: SocialPeer; name: string; request: (id: string, action: FriendAction) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(action: FriendAction) {
    setBusy(true); setError('');
    try { await request(peer.id, action); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Couldn’t update friendship.'); }
    finally { setBusy(false); }
  }
  if (peer.friend) return <small className="lock-pill">Friends</small>;
  return <div className="people-actions">
    {peer.request === 'sent'
      ? <button className="text-action" disabled={busy} onClick={() => void act('dismiss')}
        aria-label={`Cancel friend request to ${name}`}>Request sent · Cancel</button>
      : peer.request === 'received' ? <>
        <button className="secondary" disabled={busy} onClick={() => void act('accept')}
          aria-label={`Accept friend request from ${name}`}>Accept friend</button>
        <button className="text-action" disabled={busy} onClick={() => void act('dismiss')}
          aria-label={`Decline friend request from ${name}`}>Decline</button>
      </> : <button className="secondary" disabled={busy} onClick={() => void act('send')}
        aria-label={`Add ${name} as friend`}><UserPlus aria-hidden="true"/>Add friend</button>}
    {error && <small className="error" role="alert">{error}</small>}
  </div>;
}
