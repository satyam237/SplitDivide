'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowLeft, ChevronRight, Copy, UserPlus } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import type { SocialClient } from '../../contracts/messaging';
import { friendProfile } from '../../client/social';
import { useSocialState } from '../../client/use-social';
import { listFriends, listSharedFriends, profileRows, type ProfileFriend } from '../../domain/social';
import { Avatar, GroupArt } from '../../ui/elements';
import { FriendChat } from './chat';
import { SharedChat } from './shared-chat';
import { FriendActions } from './friend-actions';
import { ProfileDetails } from './profile';

type FriendsProps = { groups: Group[]; client?: SocialClient };

function useFriends({ groups, client }: FriendsProps) {
  const { state, error, refresh, requestFriend } = useSocialState(client);
  const friends: ProfileFriend[] | null = !state ? null : 'peers' in state ? listSharedFriends(groups, state.peers)
    : listFriends(groups).map(friend => ({ ...friend, profile: friendProfile(state, friend.key) }));
  const pending = error
    ? <div className="empty" role="alert">Couldn’t load friends.
      <button className="text-action" onClick={() => void refresh()}>Try again</button></div>
    : <p className="hint" role="status">Loading friends…</p>;
  const requests = state && 'peers' in state ? state.peers.filter(peer => peer.request === 'received') : [];
  return { friends, pending, error, requests, requestFriend };
}

function FriendInvite({ client }: { client: SocialClient }) {
  const [invite, setInvite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  async function create() {
    setBusy(true); setError(''); setCopied(false);
    try {
      const { token } = await client.friendInvite();
      setInvite(`${location.origin}/#friend=${token}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t create a friend invite link.');
    } finally { setBusy(false); }
  }
  return <section className="panel account-callout friend-invite" aria-label="Invite a friend">
    <h2><UserPlus size={19} aria-hidden="true"/> Invite a friend</h2>
    <p>Share a private link to Splitdvide. After they open it and sign in or create an account, they’ll be added as your friend.</p>
    {invite ? <>
      <label>Friend invite link<input readOnly value={invite} onFocus={event => event.target.select()}/></label>
      <button type="button" className="secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(invite); setCopied(true); }
        catch { setError('Select the link and copy it manually.'); }
      }}><Copy size={17} aria-hidden="true"/> {copied ? 'Copied' : 'Copy link'}</button>
      <p className="hint">This private link expires in 7 days and can be used once.</p>
      {copied && <p role="status">Friend invite link copied.</p>}
    </> : <button type="button" className="secondary" disabled={busy} onClick={() => void create()}>
      <UserPlus size={17} aria-hidden="true"/> {busy ? 'Creating link…' : 'Create friend invite link'}
    </button>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

export function FriendList({ groups, client }: FriendsProps) {
  const { friends, pending, error, requests, requestFriend } = useFriends({ groups, client });
  if (!friends || error) return pending;
  if (!friends.length) return <>
    {client && <FriendInvite client={client}/>}
    <p className="empty">
      {client ? 'No friends yet. Invite someone with your friend link or from a group’s Members tab.'
        : 'Add people to a group to try the local chat preview.'}
    </p>
  </>;
  return <>
    {client && <FriendInvite client={client}/>}
    {!!requests.length && <section aria-label="Friend requests" className="panel mt-4">
      {requests.map(peer => <div key={peer.id} className="row people-row">
        <strong className="row-content">{peer.name} sent a friend request</strong>
        <FriendActions peer={peer} name={peer.name ?? 'Group contact'} request={requestFriend}/>
      </div>)}
    </section>}
    <p className="hint social-hint">{client
      ? 'Friends can join your groups directly. To become friends with a group contact, choose Add friend in the group’s Members tab.'
      : 'Local preview only. Messages stay in this browser.'}</p>
    <div className="panel">{friends.map(friend => {
      const username = profileRows(friend.name, friend.profile).find(row => row.field === 'username')?.value;
      const count = friend.groups.length;
      return <Link className="row friend-row" prefetch={false} key={friend.key}
        href={`/?view=social&tab=friends&friend=${encodeURIComponent(friend.key)}`}>
        <Avatar name={friend.name}/>
        <span className="row-content">
          <strong>{friend.name}</strong>
          <small>{client && count > 0 && (friend.direct ? 'Friend · ' : 'Group contact · ')}{count ? `${count} common ${count === 1 ? 'group' : 'groups'}` : 'Direct friend'}{username ? ` · @${username}` : ''}</small>
          {client && count > 0 && <small>{friend.groups.map(group => group.name).join(' · ')}</small>}
        </span>
        <ChevronRight className="chevron" size={18} aria-hidden="true"/>
      </Link>;
    })}</div>
  </>;
}

export function FriendDetail({ groups, friendKey, client }: FriendsProps & { friendKey: string }) {
  const { friends, pending, error } = useFriends({ groups, client });
  if (!friends) return pending;
  const friend = friends.find(item => item.key === friendKey);
  if (!friend) return <>
    <Link className="text-action friend-back" href="/?view=social&tab=friends"><ArrowLeft size={18}/> Friends</Link>
    <p className="empty">This person isn’t in any of your groups anymore.</p>
  </>;
  return <FriendView friend={friend} client={client} profileError={error}/>;
}

function FriendView({ friend, client, profileError }: {
  friend: ProfileFriend;
  client?: SocialClient;
  profileError: boolean;
}) {
  const count = friend.groups.length;
  return <>
    <Link className="text-action friend-back" href="/?view=social&tab=friends"><ArrowLeft size={18}/> Friends</Link>
    <header className="page-head friend-head">
      <Avatar name={friend.name}/>
      <div className="grow min-w-0">
        <h1>{friend.name}</h1>
        <p className="subtle">{count ? `${count} common ${count === 1 ? 'group' : 'groups'} with you` : 'Direct friend'}</p>
      </div>
    </header>
    <div className="friend-sections">
      <section aria-labelledby="friend-profile-title">
        <h2 id="friend-profile-title">Profile information</h2>
        <p className="hint">Only details {friend.name} has chosen to make public are shown.</p>
        {profileError ? <p className="empty">Couldn’t refresh this profile.</p>
          : <ProfileDetails name={friend.name} profile={friend.profile} label={`${friend.name}’s public profile`}/>}
      </section>
      <section aria-labelledby="friend-groups-title">
        <h2 id="friend-groups-title">Common groups</h2>
        {friend.groups.length ? <div className="panel">{friend.groups.map(group => <Link className="row" prefetch={false}
          key={group.id} href={`/?group=${group.id}`}>
          <GroupArt theme={group.theme}/>
          <span className="row-content">
            <strong>{group.name}</strong>
            <small>{group.members.length} {group.members.length === 1 ? 'member' : 'members'}</small>
          </span>
          <ChevronRight className="chevron" size={18} aria-hidden="true"/>
        </Link>)}</div> : <p className="empty">No common groups yet. You can still chat as friends.</p>}
      </section>
      {client ? <SharedChat key={friend.key} client={client} peerId={friend.key} friendName={friend.name}/>
        : <FriendChat key={friend.key} friendKey={friend.key} friendName={friend.name}/>}
    </div>
  </>;
}
