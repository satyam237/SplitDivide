'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Copy, Link2, MessageCircle, Search, UserPlus } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import type { SocialClient } from '../../contracts/messaging';
import { visibleUsername } from '../../contracts/social';
import { friendProfile } from '../../client/social';
import { useSocialState } from '../../client/use-social';
import { listFriends, listSharedFriends, type ProfileFriend } from '../../domain/social';
import { activeMembers } from '../../domain/money';
import { Avatar, GroupArt } from '../../ui/elements';
import { FriendChat } from './chat';
import { SharedChat } from './shared-chat';
import { FriendActions } from './friend-actions';
import { ProfileIdentity } from './profile';

type FriendsProps = { groups: Group[]; client?: SocialClient };
const inbox = '/?view=social&tab=friends';
const thread = (key: string) => `${inbox}&friend=${encodeURIComponent(key)}`;

function useFriends({ groups, client }: FriendsProps) {
  const { state, error, refresh, requestFriend } = useSocialState(client);
  const friends = !state ? null : 'peers' in state ? listSharedFriends(groups, state.peers)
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
  async function copy() {
    setError('');
    try { await navigator.clipboard.writeText(invite); setCopied(true); }
    catch { setCopied(false); setError('Select the link and copy it manually.'); }
  }
  return <section className="panel friend-invite" aria-label="Invite a friend">
    <div className="invite-intro">
      <UserPlus size={21} aria-hidden="true"/>
      <div><h2>Invite a friend</h2><p className="hint">Share a private, one-time link. It expires in 7 days.</p></div>
    </div>
    {invite ? <div className="invite-copy">
      <input aria-label="Friend invite link" readOnly value={invite} onFocus={event => event.target.select()}/>
      <button type="button" className="secondary" onClick={copy}>
        {copied ? <Check size={17}/> : <Copy size={17}/>} {copied ? 'Copied' : 'Copy link'}
      </button>
      {copied && <span className="sr-only" role="status">Friend invite link copied.</span>}
    </div> : <button type="button" className="secondary" disabled={busy} onClick={create}>
      <Link2 size={17} aria-hidden="true"/> {busy ? 'Creating link…' : 'Create friend invite link'}
    </button>}
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

function Inbox({ friends, client }: { friends: ProfileFriend[]; client?: SocialClient }) {
  const [search, setSearch] = useState('');
  const query = search.trim().replace(/^@/, '').toLowerCase();
  const matches = friends.filter(friend => friend.name.toLowerCase().includes(query) ||
    visibleUsername(friend.profile).toLowerCase().includes(query));
  return <section className="panel inbox" aria-label="Direct messages">
    <div className="inbox-tools">
      <h2>Messages</h2>
      <label className="inbox-search"><Search size={17} aria-hidden="true"/>
        <input type="search" aria-label="Search friends" placeholder="Search friends" value={search}
          onChange={event => setSearch(event.target.value)}/>
      </label>
    </div>
    {!matches.length && <p className="inbox-empty" role="status">No friends found.</p>}
    {matches.map(friend => {
      const username = visibleUsername(friend.profile);
      const count = friend.groups.length;
      const common = count === 1 ? friend.groups[0].name : count ? `${count} common groups` : 'Direct friend';
      const relation = client && count > 0 ? `${friend.direct ? 'Friend' : 'Group contact'} · ` : '';
      const subtitle = [username ? `@${username}` : '', `${relation}${common}`].filter(Boolean).join(' · ');
      return <div className="inbox-item" key={friend.key}>
        <Link className="inbox-avatar" prefetch={false} href={`${thread(friend.key)}&profile=inbox`}
          aria-label={`View ${friend.name}’s profile`}><Avatar name={friend.name}/></Link>
        <Link className="friend-row" prefetch={false} href={thread(friend.key)}
          aria-label={`Message ${friend.name}, ${subtitle}`}>
          <span className="row-content">
            <strong>{friend.name}</strong>
            <small>{subtitle}</small>
          </span>
          <MessageCircle size={20} aria-hidden="true"/>
        </Link>
      </div>;
    })}
  </section>;
}

export function FriendList({ groups, client }: FriendsProps) {
  const { friends, pending, error, requests, requestFriend } = useFriends({ groups, client });
  if (!friends || error) return pending;
  const requestsPanel = requests.length ? <section aria-label="Friend requests" className="panel friend-requests">
    {requests.map(peer => <div key={peer.id} className="row people-row">
      <strong className="row-content">{peer.name} sent a friend request</strong>
      <FriendActions peer={peer} name={peer.name ?? 'Group contact'} request={requestFriend}/>
    </div>)}
  </section> : null;
  return <div className="friends-inbox">
    {friends.length > 0 && <Inbox friends={friends} client={client}/>}
    {!friends.length && client && <FriendInvite client={client}/>}
    {requestsPanel}
    {friends.length > 0 && client && <FriendInvite client={client}/>}
    {!friends.length && <div className="empty inbox-welcome">
      <MessageCircle size={27} aria-hidden="true"/>
      <strong>No conversations yet</strong>
      <p>{client ? 'When a friend accepts your link, your chat will appear here.'
        : 'Add people to a group to try the local chat preview.'}</p>
    </div>}
  </div>;
}

function FriendProfile({ friend, fromChat }: { friend: ProfileFriend; fromChat: boolean }) {
  const chat = thread(friend.key);
  return <section className="friend-profile">
    <header>
      <Link className="text-action" href={fromChat ? chat : inbox} replace={fromChat}>
        <ArrowLeft/>{fromChat ? 'Back to chat' : 'Friends'}
      </Link>
      {!fromChat && <Link className="secondary" href={chat}><MessageCircle/>Message</Link>}
    </header>
    <ProfileIdentity heading name={friend.name} profile={friend.profile}/>
    <div className="friend-groups">
    <h2>Common groups</h2>
    {friend.groups.length ? <div className="panel">{friend.groups.map(group => {
      const count = activeMembers(group).length;
      return <Link className="row" prefetch={false} key={group.id} href={`/?group=${group.id}`}>
        <GroupArt theme={group.theme}/>
        <span className="row-content"><strong>{group.name}</strong>
          <small>{count} {count === 1 ? 'member' : 'members'}</small>
        </span>
        <ChevronRight className="chevron" size={18} aria-hidden="true"/>
      </Link>;
    })}</div> : <p className="hint">No common groups yet.</p>}
    </div>
  </section>;
}

export function FriendDetail({ groups, friendKey, client }: FriendsProps & { friendKey: string }) {
  const { friends, pending, error } = useFriends({ groups, client });
  const profile = useSearchParams().get('profile');
  const fromInbox = profile === 'inbox';
  const fromChat = profile === 'chat';
  const friend = friends?.find(item => item.key === friendKey);
  if (!friend || (error && (fromInbox || fromChat))) return <>
    <Link className="text-action" href={inbox}><ArrowLeft/> Friends</Link>
    {error || !friends ? pending : <p className="empty">This friend is no longer available.</p>}
  </>;
  const username = visibleUsername(friend.profile);
  return <>
    {(fromInbox || fromChat) && <FriendProfile friend={friend} fromChat={fromChat}/>}
    {/* Keep the thread and unsent draft mounted during a profile visit. */}
    {!fromInbox && <div hidden={fromChat} className="dm-thread">
      <header className="dm-header">
        <Link className="icon-button" aria-label="Back to friends" href={inbox}><ArrowLeft size={21}/></Link>
        <Link className="dm-person" href={`${thread(friend.key)}&profile=chat`} aria-label={`View ${friend.name}’s profile`}>
          <Avatar name={friend.name}/>
          <div><h1>{friend.name}</h1>{username && <small>@{username}</small>}</div>
          <ChevronRight size={16} aria-hidden="true"/>
        </Link>
      </header>
      {client ? <SharedChat key={friend.key} client={client} peerId={friend.key} friendName={friend.name}/>
        : <FriendChat key={friend.key} friendKey={friend.key} friendName={friend.name}/>}
    </div>}
  </>;
}
