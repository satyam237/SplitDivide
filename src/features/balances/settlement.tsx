import { ArrowDownLeft, ArrowRight, ArrowUpRight, CheckCircle2, History } from 'lucide-react';
import { earlierPayments } from '../../domain/money/earlier-payments';
import type { Group, Payment, Save } from '../../contracts/ledger';
import { activeMembers, leaderPlan, money, suggestions } from '../../domain/money';
import { who } from '../../ui/elements';
import { Form } from '../../ui/form';

type Plan = ReturnType<typeof leaderPlan>;

function LeaderTotals({ plan, group }: { plan: Plan; group: Group }) {
  return <div className="grid gap-3 rounded-2xl bg-[var(--tint)] p-4 text-[var(--pine)]">
    <dl className="grid grid-cols-2 gap-3">
      <div>
        <dt className="flex items-center gap-1 text-sm"><ArrowDownLeft size={16}/>To collect</dt>
        <dd className="text-xl font-bold wrap-anywhere">{money(plan.collect, group.currency)}</dd>
      </div>
      <div>
        <dt className="flex items-center gap-1 text-sm"><ArrowUpRight size={16}/>To pay out</dt>
        <dd className="text-xl font-bold wrap-anywhere">{money(plan.distribute, group.currency)}</dd>
      </div>
    </dl>
    <p className="border-t border-[var(--pine)]/15 pt-3 text-sm">{plan.own === 0 ? 'You break even on this route.' :
      <>You {plan.own > 0 ? 'keep' : 'contribute'} <strong>{money(Math.abs(plan.own), group.currency)}</strong> in total on this route.</>}</p>
  </div>;
}

function Direction({ group, payment }: { group: Group; payment: Payment }) {
  return <strong>{who(group, payment.from)} <ArrowRight aria-label="pays" size={16}/> {who(group, payment.to)}</strong>;
}

function Progress({ totals, currency }: { totals?: { paid: number; received: number }; currency: string }) {
  if (!totals) return null;
  return <small>{[totals.paid ? `Paid ${money(totals.paid, currency)}` : '', totals.received ? `Received ${money(totals.received, currency)}` : '']
    .filter(Boolean).join(' · ')} on this route</small>;
}

/** Only the group creator can switch the route. Every member sees the same plan. */
export function Settlement({ group, pay, recordEarlier, changeRoute }: {
  group: Group; pay: (payment: Payment) => void; recordEarlier: (beforeExpenseId: string) => void; changeRoute: () => void;
}) {
  const earlier = earlierPayments(group)[0];
  const owner = group.ownerId === group.viewerId;
  const plan = group.settlement?.mode === 'leader' ? leaderPlan(group) : null;
  const transfers = plan?.transfers ?? suggestions(group);
  const mine = transfers.find(p => p.from === group.viewerId || p.to === group.viewerId);
  // Put the viewer's action first in a large group without changing the route.
  const ordered = plan && !owner && mine ? [mine, ...transfers.filter(p => p !== mine)] : transfers;
  const open = new Set(transfers.flatMap(p => [p.from, p.to]));
  const completed = plan ? activeMembers(group).filter(m => !open.has(m.id) && plan.progress.has(m.id)) : [];
  return <section aria-label="Settlement" className="max-[840px]:order-first">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h2>Settle up</h2>
      {owner && <button className="text-action" type="button" onClick={changeRoute}>
        {plan ? 'Switch to direct' : 'Settle through me'}
      </button>}
    </div>
    <div className="grid gap-3">
      {plan ? <>
        <p className="text-sm font-semibold">{owner ? 'Settling through you' : `Settling through ${plan.leader.name}`}</p>
        {owner ? <LeaderTotals plan={plan} group={group}/> : <p className="hint">{!mine ? 'You have no remaining payment.' :
          mine.from === group.viewerId ? `Pay ${money(mine.amount, group.currency)} to ${plan.leader.name}.` :
            `${plan.leader.name} will pay you ${money(mine.amount, group.currency)}.`}</p>}
      </> : <p className="subtle">Direct payments</p>}
      {!transfers.length ? <p className="empty">All settled</p> : <div className="panel">{ordered.map(p => {
        const other = p.from === group.ownerId ? p.to : p.from;
        const involved = p.from === group.viewerId || p.to === group.viewerId;
        return <div className="row transfer" key={JSON.stringify([p.from, p.to])}>
          <span className="row-content"><Direction group={group} payment={p}/>
            <small>{money(p.amount, group.currency)}{plan && ' left'}</small>
            <Progress totals={plan?.progress.get(other)} currency={group.currency}/>
          </span>
          {involved && <button className="secondary" onClick={() => pay(p)}>Record payment</button>}
        </div>;
      })}</div>}
      {completed.length > 0 && <div className="panel">{completed.map(m => <div className="row" key={m.id}>
        <CheckCircle2 size={18} className="credit"/>
        <span className="row-content"><strong>{who(group, m.id)} · Settled</strong><Progress totals={plan?.progress.get(m.id)} currency={group.currency}/></span>
      </div>)}</div>}
      {!!transfers.length && <p className="hint">{plan ? 'Each payment goes to or from the group leader.' :
        'Suggested payments use net balances, so you may repay someone other than the original payer.'} Only record payments you made or received.</p>}
      {earlier && <button className="secondary" type="button" onClick={() => recordEarlier(earlier.before.id)}>
        <History size={17} aria-hidden="true"/>Record earlier payment
      </button>}
    </div>
  </section>;
}

export function RouteConfirmation({ group, save }: { group: Group; save: Save }) {
  const mode = group.settlement?.mode === 'leader' ? 'direct' : 'leader';
  const plan = mode === 'leader' ? leaderPlan(group) : null;
  const transfers = plan?.transfers ?? suggestions(group, 'direct');
  return <Form label={plan ? 'Confirm settle through me' : 'Confirm direct payments'}
    submit={() => save({ type: 'setSettlementRoute', groupId: group.id, revision: group.revision, mode })}>
    <p>{plan ? <>In <strong>{group.name}</strong>, everyone who owes money will pay you. You’ll pay each person who is owed.</> :
      <>Members of <strong>{group.name}</strong> will settle directly with each other based on the remaining balances.</>}</p>
    {plan && <LeaderTotals plan={plan} group={group}/>}
    {transfers.length > 0 && <div className="panel">{transfers.map(p =>
      <div key={JSON.stringify([p.from, p.to])} className="row transfer">
        <span className="row-content"><Direction group={group} payment={p}/></span><strong>{money(p.amount, group.currency)}</strong>
      </div>)}
    </div>}
    <p className="hint">Everyone will see the new route. Past payments stay recorded. This does not move money or mark any payment as made.</p>
  </Form>;
}
