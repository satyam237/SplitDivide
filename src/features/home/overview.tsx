import Link from 'next/link';
import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Eye, EyeOff, X } from 'lucide-react';
import type { Currency, Group } from '../../contracts/ledger';
import type { SocialClient } from '../../contracts/messaging';
import { activeMembers, money, myBalance } from '../../domain/money';
import { Balance, GroupArt, Members } from '../../ui/elements';
import { BalanceHighlights, SharedBalanceHighlights } from './balance-highlights';

export function Summary({ groups, client }: { groups: Group[]; client?: SocialClient }) {
  const [hidden, setHidden] = useState(false);
  const currencies = [...new Set<Currency>(groups.map(group => group.currency ?? 'INR'))];
  const totals = currencies.map(currency => {
    const nets = groups.filter(group => (group.currency ?? 'INR') === currency).map(myBalance);
    const credit = nets.reduce((total, n) => total + Math.max(0, n), 0);
    const debt = nets.reduce((total, n) => total + Math.max(0, -n), 0);
    return { currency, credit, debt, net: credit - debt };
  });
  const single = totals.length <= 1 ? totals[0] : undefined;
  return <>
    <section className="summary" aria-label="Balance overview">
      <div className="summary-text">
        <div className="summary-label">{single ? 'Total balance' : 'Balances by currency'}
          <button className="icon-button" aria-label={hidden ? 'Show summary amounts' : 'Hide summary amounts'} onClick={() => setHidden(!hidden)}>
            {hidden ? <EyeOff size={18}/> : <Eye size={18}/>}
          </button>
        </div>
        {single && <>
          <p className="total">{hidden ? '••••' : `${single.net > 0 ? '+' : ''}${money(single.net, single.currency)}`}</p>
          <div className="summary-pair">
            <div><span><ArrowDownLeft/>You’re owed</span><strong>{hidden ? '••••' : money(single.credit, single.currency)}</strong></div>
            <div><span><ArrowUpRight/>You owe</span><strong>{hidden ? '••••' : money(single.debt, single.currency)}</strong></div>
          </div>
        </>}
        {!single && totals.map(item => <div className="summary-pair" key={item.currency}>
          <div><span>{item.currency} · <ArrowDownLeft/>You’re owed</span><strong>{hidden ? '••••' : money(item.credit, item.currency)}</strong></div>
          <div><span>{item.currency} · <ArrowUpRight/>You owe</span><strong>{hidden ? '••••' : money(item.debt, item.currency)}</strong></div>
        </div>)}
      </div>
    </section>
    {!hidden && (client ? <SharedBalanceHighlights groups={groups} client={client}/> : <BalanceHighlights groups={groups}/>)}
  </>;
}

// The page remounts on navigation. Announce only memberships that arrived
// while this page was open, without taking the user out of their current task.
export function NewGroupNotice({ groups }: { groups: Group[] }) {
  const [seen, setSeen] = useState(() => new Set(groups.map(group => group.id)));
  const added = groups.find(group => group.ownerId !== group.viewerId && !seen.has(group.id));
  return <div role="status">
    {added && <div className="panel row mb-4">
      <span className="row-content">You were added to {added.name}.</span>
      <Link className="text-action shrink-0" href={`/?group=${added.id}`}>Open group</Link>
      <button type="button" className="icon-button" aria-label="Dismiss group notice"
        onClick={() => setSeen(new Set(seen).add(added.id))}><X size={18}/></button>
    </div>}
  </div>;
}

export function GroupList({ groups }: { groups: Group[] }) {
  return <div className="panel group-list">{groups.map(group => <Link className="row group-row" prefetch={false} key={group.id} href={`/?group=${group.id}`}>
    <GroupArt theme={group.theme} photo={group.photo}/>
    <span className="row-content"><strong>{group.name} <small className="subtle">{group.currency}</small></strong><span className="group-meta">
      <Members members={activeMembers(group)}/><small>{activeMembers(group).length} {activeMembers(group).length === 1 ? 'member' : 'members'}</small>
    </span></span>
    <Balance group={group}/><ChevronRight className="chevron" size={18}/>
  </Link>)}</div>;
}
