'use client';

import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import type { SocialClient } from '../../contracts/messaging';
import { friendProfile } from '../../client/social';
import { useSocialState } from '../../client/use-social';
import { listFriends, listSharedFriends, profileRows, type ProfileFriend } from '../../domain/social';
import { Avatar, GroupArt } from '../../ui/elements';
import { FriendChat } from './chat';
import { SharedChat } from './shared-chat';
import { ProfileDetails } from './profile';

type FriendsProps = { groups: Group[]; client?: SocialClient };

function useFriends({ groups, client }: FriendsProps) {
  const { state, error, refresh } = useSocialState(client);
  const friends = !state ? null : 'peers' in state ? listSharedFriends(groups, state.peers)
    : listFriends(groups).map(friend => ({ ...friend, profile: friendProfile(state, friend.key) }));
  const pending = error
    ? <div className="empty" role="alert">Couldn’t load friends.
      <button className="text-action" onClick={() => void refresh()}>Try again</button></div>
    : <p className="hint" role="status">Loading friends…</p>;
  return { friends, pending, error };
}

export function FriendList({ groups, client }: FriendsProps) {
  const { friends, pending, error } = useFriends({ groups, client });
  if (!friends || error) return pending;
  if (!friends.length) return <p className="empty">
    {client ? 'Invite someone from the Members tab of a group. They’ll appear here after they join and sign in.'
      : 'Add people to a group to try the local chat preview.'}
  </p>;
  return <>
    <p className="hint social-hint">{client
      ? 'Chat with people who have joined your groups. Use the group names to check who you’re messaging.'
      : 'Local preview only. Messages stay in this browser.'}</p>
    <div className="panel">{friends.map(friend => {
      const username = profileRows(friend.name, friend.profile).find(row => row.field === 'username')?.value;
      const count = friend.groups.length;
      return <Link className="row friend-row" prefetch={false} key={friend.key}
        href={`/?view=social&tab=friends&friend=${encodeURIComponent(friend.key)}`}>
        <Avatar name={friend.name}/>
        <span className="row-content">
          <strong>{friend.name}</strong>
          <small>{count} common {count === 1 ? 'group' : 'groups'}{username ? ` · @${username}` : ''}</small>
          {client && <small>{friend.groups.map(group => group.name).join(' · ')}</small>}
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
        <p className="subtle">{count} common {count === 1 ? 'group' : 'groups'} with you</p>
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
        <div className="panel">{friend.groups.map(group => <Link className="row" prefetch={false}
          key={group.id} href={`/?group=${group.id}`}>
          <GroupArt theme={group.theme}/>
          <span className="row-content">
            <strong>{group.name}</strong>
            <small>{group.members.length} {group.members.length === 1 ? 'member' : 'members'}</small>
          </span>
          <ChevronRight className="chevron" size={18} aria-hidden="true"/>
        </Link>)}</div>
      </section>
      {client ? <SharedChat key={friend.key} client={client} peerId={friend.key} friendName={friend.name}/>
        : <FriendChat key={friend.key} friendKey={friend.key} friendName={friend.name}/>}
    </div>
  </>;
}
