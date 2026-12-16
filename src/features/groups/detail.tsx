import Link from 'next/link';
import { ArrowLeft, ArrowRight, Plus, UserPlus } from 'lucide-react';
import type { Group, Payment } from '../../contracts/ledger';
import { money, myBalance, positions, spending, suggestions } from '../../domain/money';
import { Avatar, Balance, GroupArt, who } from '../../ui/elements';
import { Activity, type Inspect } from '../activity/list';

export function GroupDetail({ group, tab, addMember, addExpense, pay, inspect }: {
  group: Group; tab: string; addMember: () => void; addExpense: () => void;
  pay: (payment: Payment) => void; inspect: Inspect;
}) {
  const transfers = suggestions(group);
  return <>
    <Link className="text-action" href="/?view=groups"><ArrowLeft size={18}/> All groups</Link>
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
      <section><h2>Member balances</h2><div className="panel">{positions(group).map(m => <div key={m.id} className="row">
        <Avatar name={m.name}/><strong className="row-content">{who(group, m.id)}</strong>
        <span className={`balance ${m.net > 0 ? 'credit' : m.net < 0 ? 'debit' : ''}`}>
          <small>{m.net > 0 ? 'Gets back' : m.net < 0 ? 'Owes' : 'Settled up'}</small>{m.net !== 0 && <strong>{money(Math.abs(m.net))}</strong>}
        </span></div>)}</div></section>
      <section><h2>Settle up</h2>
        {!transfers.length ? <p className="empty">All settled</p> : <div className="panel">{transfers.map(p => {
          const involved = [p.from, p.to].includes(group.viewerId);
          return <div className="row transfer" key={`${p.from}-${p.to}`}>
            <span className="row-content"><strong>{who(group, p.from)} <ArrowRight aria-label="pays" size={16}/> {who(group, p.to)}</strong><small>{money(p.amount)}</small></span>
            {involved && <button className="secondary" onClick={() => pay(p)}>Record payment</button>}
          </div>;
        })}</div>}
        {!!transfers.length && <p className="hint mt-4">Suggested payments use net balances, so you may repay someone other than the original payer. Only record payments you made or received.</p>}
      </section>
    </div>}
    {tab === 'members' && <><div className="panel">{group.members.map(m => <div className="row" key={m.id}><Avatar name={m.name}/><strong>{m.name}{m.id === group.viewerId ? ' (you)' : ''}</strong></div>)}</div>
      <button className="secondary mt-4" onClick={addMember}><UserPlus/> Add member</button></>}
  </>;
}
