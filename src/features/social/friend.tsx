'use client';

import Link from 'next/link';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import { friendProfile } from '../../client/social';
import { useSocialState } from '../../client/use-social';
import { listFriends, profileRows, type FriendSummary } from '../../domain/social';
import { Avatar, GroupArt } from '../../ui/elements';
import { FriendChat } from './chat';
import { ProfileDetails } from './profile';

export function FriendList({ groups }: { groups: Group[] }) {
  const { state } = useSocialState();
  const friends = listFriends(groups);
  if (!friends.length) return <p className="empty">
    No friends yet. Add people to a group and they’ll appear here for private, encrypted chat.
  </p>;
  return <>
    <p className="hint social-hint">Tap a friend to see their public profile, shared groups and encrypted chat.</p>
    <div className="panel">{friends.map(friend => {
      const profile = friendProfile(state, friend.key);
      const username = profileRows(friend.name, profile).find(row => row.field === 'username')?.value;
      const count = friend.groups.length;
      return <Link className="row friend-row" prefetch={false} key={friend.key}
        href={`/?view=social&tab=friends&friend=${encodeURIComponent(friend.key)}`}>
        <Avatar name={friend.name}/>
        <span className="row-content">
          <strong>{friend.name}</strong>
          <small>{count} common {count === 1 ? 'group' : 'groups'}{username ? ` · @${username}` : ''}</small>
        </span>
        <ChevronRight className="chevron" size={18} aria-hidden="true"/>
      </Link>;
    })}</div>
  </>;
}

export function FriendDetail({ groups, friendKey }: { groups: Group[]; friendKey: string }) {
  const { state, error } = useSocialState();
  const friend = listFriends(groups).find(item => item.key === friendKey);
  if (!friend) return <>
    <Link className="text-action friend-back" href="/?view=social&tab=friends"><ArrowLeft size={18}/> Friends</Link>
    <p className="empty">This person isn’t in any of your groups anymore.</p>
  </>;
  return <FriendView friend={friend} profileState={state} profileError={error}/>;
}

function FriendView({ friend, profileState, profileError }: {
  friend: FriendSummary;
  profileState: ReturnType<typeof useSocialState>['state'];
  profileError: boolean;
}) {
  const profile = friendProfile(profileState, friend.key);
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
        {profileState
          ? <ProfileDetails name={friend.name} profile={profile} label={`${friend.name}’s public profile`}/>
          : profileError
            ? <p className="empty">Couldn’t load this profile.</p>
            : <p className="empty" role="status">Loading profile…</p>}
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
      <FriendChat key={friend.key} friendKey={friend.key} friendName={friend.name}/>
    </div>
  </>;
}
