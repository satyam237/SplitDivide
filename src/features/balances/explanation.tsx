import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Entry, Group, Member } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { change, money, positions } from '../../domain/money';
import { Avatar, coverage, Sheet, who } from '../../ui/elements';
import styles from './explanation.module.css';

function signedMoney(amount: number) {
  return `${amount > 0 ? '+' : ''}${money(amount)}`;
}

function tone(amount: number) {
  return amount > 0 ? 'credit' : amount < 0 ? 'debit' : undefined;
}

export function MemberBalances({ group }: { group: Group }) {
  const [selectedId, select] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const balances = positions(group);
  const selected = balances.find(member => member.id === selectedId);

  useEffect(() => {
    // Sheet has no built-in trigger, so return focus to the row that opened it.
    if (!selectedId && trigger.current) {
      trigger.current.focus();
      trigger.current = null;
    }
  }, [selectedId]);

  return <section>
    <h2>Member balances</h2>
    <p className={`hint ${styles.hint}`}>Select a member to see how their balance was calculated.</p>
    <div className="panel">{balances.map(member => <button type="button" key={member.id} className="row"
      aria-haspopup="dialog" onClick={event => { trigger.current = event.currentTarget; select(member.id); }}>
      <Avatar name={member.name}/><strong className="row-content">{member.id === group.viewerId ? 'You' : member.name}</strong>
      <span className={`balance ${tone(member.net) ?? ''}`}>
        <small>{member.net > 0 ? 'Gets back' : member.net < 0 ? 'Owes' : 'Settled up'}</small>
        {member.net !== 0 && <strong>{money(Math.abs(member.net))}</strong>}
      </span>
      <ChevronRight className={styles.chevron} aria-hidden="true" size={17}/>
    </button>)}</div>
    {selected && <Sheet title={selected.id === group.viewerId ? 'Your balance' : `Balance for ${selected.name}`}
      busy={false} close={() => select(null)}>
      <Explanation group={group} member={selected}/>
    </Sheet>}
  </section>;
}

function Explanation({ group, member: { id, net } }: { group: Group; member: Member & { net: number } }) {
  let paid = 0, share = 0, sent = 0, received = 0, coveredForOthers = 0, coveredByOthers = 0;
  const lines: { entry: Entry; title: string; detail: string; impact: number }[] = [];
  for (const entry of group.entries) {
    if (entry.kind === 'payment') {
      const outgoing = entry.from === id;
      const impact = change(entry, id);
      if (!outgoing && !impact) continue;
      if (outgoing) {
        sent += entry.amount;
        coveredForOthers += entry.amount - impact;
      } else if (entry.to === id) received += entry.amount;
      else coveredByOthers += impact;
      const route = `${who(group, entry.from)} → ${who(group, entry.to)}`;
      lines.push({ entry, title: outgoing ? 'Payment sent' : entry.to === id ? 'Payment received' : 'Paid on behalf',
        detail: entry.allocations ? `${route} · ${money(entry.amount)} · ${coverage(group, entry)}` : route, impact });
    } else {
      const isPayer = entry.payerId === id;
      const allocation = entry.shares.find(s => s.memberId === id);
      if (!isPayer && !allocation) continue;
      if (isPayer) paid += entry.amount;
      const allocated = allocation?.amount ?? 0;
      share += allocated;
      const payer = isPayer ? `Paid ${money(entry.amount)}` : `Paid by ${who(group, entry.payerId)}`;
      lines.push({ entry, title: entry.description, detail: `${payer} · Share ${money(allocated)}`, impact: change(entry, id) });
    }
  }
  lines.sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.entry.createdAt.localeCompare(a.entry.createdAt));
  const totals = [
    { label: 'Paid', value: paid }, { label: 'Share', value: share },
    { label: 'Sent', value: sent }, { label: 'Received', value: received },
    ...(coveredForOthers ? [{ label: 'Sent for others', value: coveredForOthers }] : []),
    ...(coveredByOthers ? [{ label: 'Covered by others', value: coveredByOthers }] : []),
  ];

  return <div className={`sheet-body ${styles.content}`} role="region" aria-label="Balance breakdown" tabIndex={0}>
    <dl className={`panel ${styles.totals}`}>
      {totals.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
      <div className={styles.net}><dt>Net</dt><dd className={tone(net)}>{signedMoney(net)}</dd></div>
    </dl>
    <p className="hint">Net is paid minus share, plus payments toward this person’s balance, minus payments received. Amounts sent for others only reduce their balances.</p>
    <div>
      <h3>Balance activity</h3>
      {lines.length ? <ul role="list" className={styles.history}>{lines.map(({ entry, title, detail, impact }) =>
        <li key={entry.id} className="row">
          <span className="row-content"><strong>{title}</strong><small>{detail}</small>
            <time dateTime={entry.date}>{dateLabel(entry.date)}</time>
          </span>
          <strong className={`${styles.impact} ${tone(impact) ?? ''}`}>{signedMoney(impact)}</strong>
        </li>
      )}</ul> : <p className={`subtle ${styles.history}`}>No expenses or payments for this member yet.</p>}
    </div>
  </div>;
}
