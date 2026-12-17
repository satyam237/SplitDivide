import Link from 'next/link';
import { ArrowLeft, Plus, UserPlus } from 'lucide-react';
import type { Group, Payment } from '../../contracts/ledger';
import { money, spending } from '../../domain/money';
import { Avatar, Balance, GroupArt } from '../../ui/elements';
import { Activity, type Inspect } from '../activity/list';
import { MemberBalances } from '../balances/explanation';
import { Settlement } from '../balances/settlement';

export function GroupDetail({ group, tab, addMember, addExpense, pay, changeRoute, inspect, manageInvite }: {
  group: Group; tab: string; addMember: () => void; addExpense: () => void;
  pay: (payment: Payment) => void; changeRoute: () => void; inspect: Inspect;
  manageInvite?: (memberId: string) => void;
}) {
  return <>
    <Link className="text-action" href="/?view=groups"><ArrowLeft size={18}/> All groups</Link>
    <header className="page-head group-head">
      <GroupArt theme={group.theme}/><div className="grow min-w-0"><h1>{group.name}</h1><p className="subtle">{group.members.length} members · {money(spending(group))} spent</p></div>
      <Balance group={group}/>
      <button className="primary desktop-add" onClick={addExpense}><Plus/>Add expense</button>
    </header>
    <nav className="tabs" aria-label="Group details">{['Expenses', 'Balances', 'Members'].map(label =>
      <Link key={label} aria-current={tab === label.toLowerCase() ? 'page' : undefined} href={`/?group=${group.id}&tab=${label.toLowerCase()}`} scroll={false}>{label}</Link>
    )}</nav>
    {tab === 'expenses' && <Activity detail groups={[group]} inspect={inspect}/>}
    {tab === 'balances' && <div className="columns">
      <MemberBalances key={group.id} group={group}/>
      <Settlement group={group} pay={pay} changeRoute={changeRoute}/>
    </div>}
    {tab === 'members' && <><div className="panel">{group.members.map(m => <div className="row" key={m.id}>
      <Avatar name={m.name}/><strong className="row-content">{m.name}{m.id === group.viewerId ? ' (you)' : ''}
        {group.settlement?.mode === 'leader' && m.id === group.ownerId && <small>Settlement leader</small>}
      </strong>
      {manageInvite && group.inviteSlots?.includes(m.id) && <button className="secondary" onClick={() => manageInvite(m.id)}
        aria-label={`Manage invite for ${m.name}`}>{group.issuedInvites?.some(i => i.memberId === m.id) ? 'Manage link' : 'Invite'}</button>}
    </div>)}</div>
      {(!manageInvite || group.inviteSlots != null) && <button className="secondary mt-4" onClick={addMember}><UserPlus/> Add member</button>}</>}
  </>;
}
