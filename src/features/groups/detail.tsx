import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus, UserPlus } from 'lucide-react';
import type { Group, Member, Payment } from '../../contracts/ledger';
import { money, myBalance, spending, suggestions } from '../../domain/money';
import { Avatar, Balance, GroupArt, who } from '../../ui/elements';
import { Activity, type Inspect } from '../activity/list';
import { MemberBalances } from '../balances/explanation';

export function GroupDetail({ group, tab, addMember, addExpense, pay, inspect, invite }: {
  group: Group; tab: string; addMember: () => void; addExpense: () => void;
  pay: (payment: Payment) => void; inspect: Inspect; invite: (member: Member) => void;
}) {
  const transfers = tab === 'balances' ? suggestions(group) : [];
  return <>
    <Link className="text-action" href="/?view=social&tab=groups"><ArrowLeft size={18}/> All groups</Link>
    <header className="page-head group-head">
      <GroupArt theme={group.theme}/><div className="grow min-w-0"><h1>{group.name}</h1><p className="subtle">{group.members.length} members · {money(spending(group))} spent</p></div>
      <Balance net={myBalance(group)}/>
      <button className="primary desktop-add" onClick={addExpense}><Plus/>Add expense</button>
    </header>
    <nav className="tabs" aria-label="Group details">{['Expenses', 'Balances', 'Members'].map(label =>
      <Link key={label} aria-current={tab === label.toLowerCase() ? 'page' : undefined} href={`/?group=${group.id}&tab=${label.toLowerCase()}`} scroll={false}>{label}</Link>
    )}</nav>
    {tab === 'expenses' && <Activity detail groups={[group]} inspect={inspect}/>}
    {tab === 'balances' && <div className="columns">
      <MemberBalances key={group.id} group={group}/>
      <section><h2>Settle up</h2>
        {!transfers.length ? <p className="empty">All settled</p> : <div className="panel">{transfers.map(p => {
          const involved = [p.from, p.to].includes(group.viewerId);
          return <div className="row transfer" key={`${p.from}-${p.to}`}>
            <span className="row-content"><strong>{who(group, p.from)} <ArrowRight aria-label="pays" size={16}/> {who(group, p.to)}</strong><small>{money(p.amount)}</small></span>
            <button className="secondary" onClick={() => pay(p)}>
              {involved ? 'Record payment' : 'Pay on behalf'}
            </button>
          </div>;
        })}</div>}
        {!!transfers.length && <p className="hint mt-4">Suggestions use group balances, so the recipient may differ from the original payer. You can cover someone else’s balance without creating a new debt.</p>}
      </section>
    </div>}
    {tab === 'members' && <><div className="panel">{group.members.map(m => <div className="row" key={m.id}><Avatar name={m.name}/><strong className="grow">{m.name}{m.id === group.viewerId ? ' (you)' : ''}</strong>
        {group.invitableIds?.includes(m.id) && <button className="secondary" onClick={() => invite(m)}>Invite</button>}
      </div>)}</div>
      {group.viewerId === group.members[0].id && <button className="secondary mt-4" onClick={addMember}><UserPlus/> Add member</button>}</>}
  </>;
}
