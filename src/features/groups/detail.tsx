import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { ArrowLeft, Download, Plus, Settings, Settings2, UserPlus } from 'lucide-react';
import type { SharedClient } from '../../client/shared';
import { useSocialState } from '../../client/use-social';
import type { Group, Payment } from '../../contracts/ledger';
import { canAddMembers, canEditGroup, isGroupAdmin } from '../../domain/membership';
import { FriendActions } from '../social/friend-actions';
import { InvitationActions } from './invites';
import { activityCsv } from '../../domain/csv';
import { activeMembers, money, spending } from '../../domain/money';
import { Avatar, Balance, GroupArt, who } from '../../ui/elements';
import { Activity, type Inspect } from '../activity/list';
import { MemberBalances } from '../balances/explanation';
import { Settlement } from '../balances/settlement';

type MemberProps = {
  group: Group; addMember: () => void; manageInvite?: (memberId: string) => void;
  removeMember: (memberId: string) => void; permissions: () => void; settings: () => void;
  client?: SharedClient; refresh: () => void;
};

export function GroupDetail({ tab, addExpense, pay, recordEarlier, changeRoute, inspect, ...members }: MemberProps & {
  tab: string; addExpense: () => void;
  pay: (payment: Payment) => void; recordEarlier: (beforeExpenseId: string) => void; changeRoute: () => void; inspect: Inspect;
}) {
  const { group, settings } = members;
  const active = activeMembers(group);
  function exportCsv() {
    const url = URL.createObjectURL(new Blob([activityCsv([group])], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'splitdvide-group.csv'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return <>
    <div className="actions justify-between">
      <Link className="text-action" href="/?view=groups"><ArrowLeft size={18}/> All groups</Link>
      {canEditGroup(group) &&
        <button type="button" className="text-action" onClick={settings}><Settings size={18}/>Group settings</button>}
    </div>
    <header className="page-head group-head">
      <GroupArt theme={group.theme} photo={group.photo}/>
      <div className="grow min-w-0"><h1>{group.name}</h1>
        {group.description && <p className="subtle whitespace-pre-wrap wrap-anywhere">{group.description}</p>}
        <p className="subtle">{active.length} members · {money(spending(group), group.currency)} spent · {group.currency}</p></div>
      <Balance group={group}/>
      <button className="primary desktop-add" onClick={addExpense}><Plus/>Add expense</button>
    </header>
    <nav className="tabs" aria-label="Group details">{['Expenses', 'Balances', 'Members'].map(label =>
      <Link key={label} aria-current={tab === label.toLowerCase() ? 'page' : undefined} href={`/?group=${group.id}&tab=${label.toLowerCase()}`} scroll={false}>{label}</Link>
    )}</nav>
    {tab === 'expenses' && <>
      <div className="actions"><button type="button" className="text-action" disabled={!group.entries.length} onClick={exportCsv}>
        <Download size={17}/>Export CSV</button></div>
      <Activity detail groups={[group]} inspect={inspect}/>
    </>}
    {tab === 'balances' && <div className="columns">
      <MemberBalances key={group.id} group={group} inspect={inspect}/>
      <Settlement group={group} pay={pay} recordEarlier={recordEarlier} changeRoute={changeRoute}/>
    </div>}
    {tab === 'members' && <GroupMembers {...members}/>}
  </>;
}

function GroupMembers({ group, client, refresh, permissions, addMember, manageInvite, removeMember }: MemberProps) {
  const { state, requestFriend, error, refresh: refreshFriends } = useSocialState(client?.social);
  // Refresh slot-to-peer bindings on a live join instead of waiting for the social poll.
  const lastRevision = useRef(group.revision);
  useEffect(() => {
    if (client && lastRevision.current !== group.revision) void refreshFriends();
    lastRevision.current = group.revision;
  }, [client, group.revision, refreshFriends]);
  const peers = state && 'peers' in state ? state.peers : [];
  const bySlot = new Map(peers.flatMap(peer => peer.memberships
    .filter(m => m.groupId === group.id).map(m => [m.memberId, peer] as const)));
  const archived = group.members.filter(member => member.removedAt);
  const owner = group.ownerId === group.viewerId;
  const full = group.members.length + (group.pendingCount ?? 0) >= 50;
  return <>
    <div className="people-actions group-controls">
      {canAddMembers(group) && <button className="secondary" onClick={addMember} disabled={full}><UserPlus/> Add member</button>}
      {client && isGroupAdmin(group) && <button className="text-action" onClick={permissions}><Settings2 size={18}/>Group permissions</button>}
      {client && <small>{group.membersCanAdd ? 'All members can add people.'
        : group.adminIds?.length ? 'Only the creator and admins can add people.' : 'Only the owner can add people.'}</small>}
    </div>
    {full && <p className="hint">This group has reached its 50-slot limit, including invitations and past members.</p>}
    {client && error && <p className="error" role="alert">Couldn’t load friendships.
      <button className="text-action" onClick={() => void refreshFriends()}>Retry</button></p>}
    <div className="panel">
      {activeMembers(group).map(m => {
        const peer = bySlot.get(m.id);
        return <div className="row people-row" key={m.id}>
          <Avatar name={m.name}/><strong className="row-content">{m.name}{m.id === group.viewerId ? ' (you)' : ''}
            {client && m.id === group.ownerId && <small>Creator</small>}
            {group.adminIds?.includes(m.id) && <small>Admin</small>}
            {group.settlement?.mode === 'leader' && m.id === group.ownerId && <small>Settlement leader</small>}
            {peer?.profile.username && <small>@{peer.profile.username}</small>}
          </strong>
          <div className="people-actions">
            {peer && <FriendActions peer={peer} name={m.name} request={requestFriend}/>}
            {manageInvite && group.inviteSlots?.includes(m.id) && <button className="secondary" onClick={() => manageInvite(m.id)}
              aria-label={`Manage invite for ${m.name}`}>{group.issuedInvites?.some(i => i.memberId === m.id) ? 'Manage link' : 'Invite'}</button>}
            {owner && m.id !== group.ownerId &&
              <button className="text-action" aria-label={`Remove ${m.name}`} onClick={() => removeMember(m.id)}>Remove</button>}
          </div>
        </div>;
      })}
      {client && group.pendingInvites?.map(invite => <div className="row people-row" key={invite.id}>
        <Avatar name={invite.name ?? who(group, invite.inviter)}/>
        <span className="row-content">{invite.name ?? `Invited by ${who(group, invite.inviter)}`}<small>Invitation pending</small></span>
        <InvitationActions cancel id={invite.id} client={client} refresh={refresh}/>
      </div>)}
    </div>
    {!!archived.length && <p className="hint">Removed members: {archived.map(m => m.name).join(', ')}. Their past entries stay in the history.</p>}
  </>;
}
