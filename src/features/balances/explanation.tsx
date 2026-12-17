import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Entry, Group, Member } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { change, expensePayers, money, positions } from '../../domain/money';
import { Avatar, Sheet, who } from '../../ui/elements';
import styles from './explanation.module.css';

function signedMoney(amount: number, currency: string) {
  return `${amount > 0 ? '+' : ''}${money(amount, currency)}`;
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
      <Avatar name={member.name}/><strong className="row-content">{who(group, member.id)}</strong>
      <span className={`balance ${tone(member.net) ?? ''}`}>
        <small>{member.net > 0 ? 'Gets back' : member.net < 0 ? 'Owes' : 'Settled up'}</small>
        {member.net !== 0 && <strong>{money(Math.abs(member.net), group.currency)}</strong>}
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
  let paid = 0, share = 0, sent = 0, received = 0;
  const lines: { entry: Entry; title: string; detail: string; impact: number }[] = [];
  for (const entry of group.entries) {
    if (entry.kind === 'payment') {
      const outgoing = entry.from === id;
      if (!outgoing && entry.to !== id) continue;
      if (!entry.voided) {
        if (outgoing) sent += entry.amount;
        else received += entry.amount;
      }
      lines.push({ entry, title: outgoing ? 'Payment sent' : 'Payment received',
        detail: `${who(group, entry.from)} → ${who(group, entry.to)}${entry.voided ? ' · Voided' : ''}`,
        impact: change(entry, id) });
    } else {
      const payers = expensePayers(entry);
      const paidPart = payers.find(part => part.memberId === id)?.amount ?? 0;
      const isPayer = paidPart > 0;
      const allocation = entry.shares.find(s => s.memberId === id);
      const fronted = entry.payerId === id ? (entry.guests ?? []).reduce((sum, person) => sum + person.amount, 0) : 0;
      if (!isPayer && !allocation) continue;
      if (!entry.voided && isPayer) paid += paidPart;
      const allocated = allocation?.amount ?? 0;
      if (!entry.voided) share += allocated + fronted;
      const payer = isPayer ? `Paid ${money(paidPart, group.currency)}`
        : `Paid by ${payers.map(part => who(group, part.memberId)).join(' and ')}`;
      lines.push({ entry, title: entry.description,
        detail: `${payer} · Share ${money(allocated, group.currency)}${fronted ? ` · one-off ${money(fronted, group.currency)}` : ''}${entry.voided ? ' · Voided' : ''}`,
        impact: change(entry, id) });
    }
  }
  lines.sort((a, b) => b.entry.date.localeCompare(a.entry.date) || b.entry.createdAt.localeCompare(a.entry.createdAt));
  const totals = [
    { label: 'Paid', value: paid }, { label: 'Share', value: share },
    { label: 'Sent', value: sent }, { label: 'Received', value: received },
  ];

  return <div className={`sheet-body ${styles.content}`} role="region" aria-label="Balance breakdown" tabIndex={0}>
    <dl className={`panel ${styles.totals}`}>
      {totals.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{money(value, group.currency)}</dd></div>)}
      <div className={styles.net}><dt>Net</dt><dd className={tone(net)}>{signedMoney(net, group.currency)}</dd></div>
    </dl>
    <p className="hint">Net is paid minus share, plus payments sent, minus payments received. A positive net means the member gets money back; a negative net means they owe.</p>
    <div>
      <h3>Balance activity</h3>
      {lines.length ? <ul role="list" className={styles.history}>{lines.map(({ entry, title, detail, impact }) =>
        <li key={entry.id} className="row">
          <span className="row-content"><strong>{title}</strong><small>{detail}</small>
            <time dateTime={entry.date}>{dateLabel(entry.date)}</time>
          </span>
          <strong className={`${styles.impact} ${tone(impact) ?? ''}`}>{signedMoney(impact, group.currency)}</strong>
        </li>
      )}</ul> : <p className={`subtle ${styles.history}`}>No expenses or payments for this member yet.</p>}
    </div>
  </div>;
}
