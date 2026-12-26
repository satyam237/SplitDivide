import Link from 'next/link';
import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Eye, EyeOff } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import { money, myBalance } from '../../domain/money';
import { Balance, GroupArt, Members } from '../../ui/elements';

export function Summary({ groups }: { groups: Group[] }) {
  const [hidden, setHidden] = useState(false);
  const nets = groups.map(myBalance);
  const credit = nets.reduce((total, n) => total + Math.max(0, n), 0);
  const debt = nets.reduce((total, n) => total + Math.max(0, -n), 0);
  const net = credit - debt;
  return <section className="summary" aria-label="Balance overview">
    <div className="summary-text">
      <div className="summary-label">Total balance
        <button className="icon-button" aria-label={hidden ? 'Show summary amounts' : 'Hide summary amounts'} onClick={() => setHidden(!hidden)}>
          {hidden ? <EyeOff size={18}/> : <Eye size={18}/>}
        </button>
      </div>
      <p className="total">{hidden ? '••••' : `${net > 0 ? '+' : ''}${money(net)}`}</p>
      <div className="summary-pair">
        <div><span><ArrowDownLeft/>You’re owed</span><strong>{hidden ? '••••' : money(credit)}</strong></div>
        <div><span><ArrowUpRight/>You owe</span><strong>{hidden ? '••••' : money(debt)}</strong></div>
      </div>
    </div>
  </section>;
}

export function GroupList({ groups }: { groups: Group[] }) {
  return <div className="panel group-list">{groups.map(group => <Link className="row group-row" prefetch={false} key={group.id} href={`/?group=${group.id}`}>
    <GroupArt theme={group.theme}/>
    <span className="row-content"><strong>{group.name}</strong><span className="group-meta">
      <Members members={group.members}/><small>{group.members.length} {group.members.length === 1 ? 'member' : 'members'}</small>
    </span></span>
    <Balance net={myBalance(group)}/><ChevronRight className="chevron" size={18}/>
  </Link>)}</div>;
}
