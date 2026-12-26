import { useEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Group, Member } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { expensePayers, money, positions } from '../../domain/money';
import { Avatar, Sheet, who } from '../../ui/elements';
import type { Inspect } from '../activity/list';
import { memberLedger } from './member-ledger';
import styles from './explanation.module.css';

function signedMoney(amount: number, currency: string) {
  return `${amount > 0 ? '+' : ''}${money(amount, currency)}`;
}

function tone(amount: number) {
  return amount > 0 ? 'credit' : amount < 0 ? 'debit' : undefined;
}

function status(amount: number) {
  return amount > 0 ? 'Gets back' : amount < 0 ? 'Owes' : 'Settled up';
}

export function MemberBalances({ group, inspect }: { group: Group; inspect: Inspect }) {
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
    <p className={`hint ${styles.hint}`}>Select a name to see that person’s ledger, including your own.</p>
    <div className="panel">{balances.map(member => <button type="button" key={member.id} className="row"
      aria-haspopup="dialog" onClick={event => { trigger.current = event.currentTarget; select(member.id); }}>
      <Avatar name={member.name}/><strong className="row-content">{who(group, member.id)}</strong>
      <span className={`balance ${tone(member.net) ?? ''}`}>
        <small>{status(member.net)}</small>
        {member.net !== 0 && <strong>{money(Math.abs(member.net), group.currency)}</strong>}
      </span>
      <ChevronRight className={styles.chevron} aria-hidden="true" size={17}/>
    </button>)}</div>
    {selected && <Sheet title={selected.id === group.viewerId ? 'Your balance' : `Balance for ${selected.name}`}
      busy={false} close={() => select(null)}>
      <Explanation group={group} member={selected} inspect={inspect}/>
    </Sheet>}
  </section>;
}

function Explanation({ group, member: { id, net }, inspect }: {
  group: Group; member: Member & { net: number }; inspect: Inspect;
}) {
  const { lines, totals } = memberLedger(group, id);
  const { currency } = group;
  const summary = [
    { label: 'Paid', value: totals.paid }, { label: 'Share', value: totals.share },
    { label: 'Sent', value: totals.sent }, { label: 'Received', value: totals.received },
  ];

  return <div className={`sheet-body ${styles.content}`} role="region" aria-label="Balance breakdown" tabIndex={0}>
    <dl className={`panel ${styles.totals}`}>
      {summary.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{money(value, currency)}</dd></div>)}
      <div className={styles.net}><dt>Net</dt><dd className={tone(net)}>{signedMoney(net, currency)}</dd></div>
    </dl>
    <div>
      <h3>{id === group.viewerId ? 'Your ledger' : `${who(group, id)}’s ledger`}</h3>
      {lines.length ? <>
        <p className={`hint ${styles.guide}`}>Balance after each entry, newest first. Paid − share + sent − received
          {lines.some(line => !line.entry.voided && line.adjustment !== 0) &&
            ` + rounding adjustments (${signedMoney(totals.adjustment, currency)} total)`}.</p>
        <table className={styles.ledger} aria-label={`Member ledger for ${who(group, id)} in ${group.name}`}>
          <thead><tr>
            <th scope="col">Entry</th>
            <th scope="col" className={styles.split}>Paid</th>
            <th scope="col" className={styles.split}>Share</th>
            <th scope="col">Change</th>
            <th scope="col">Balance</th>
          </tr></thead>
          <tbody>{lines.map(({ entry, paid, share, oneOff, adjustment, impact, balance }) => {
            const expense = entry.kind === 'expense';
            const title = expense ? entry.description : entry.from === id ? 'Payment sent' : 'Payment received';
            const source = expense
              ? `Paid by ${expensePayers(entry).map(part => who(group, part.memberId)).join(' and ')}`
              : `${who(group, entry.from)} → ${who(group, entry.to)}`;
            const activeSplit = expense && !entry.voided;
            return <tr key={entry.id}>
              <th scope="row">
                <button type="button" className={styles.source} aria-haspopup="dialog" onClick={() => inspect(group, entry)}>
                  <strong>{title}</strong>
                  <small><time dateTime={entry.date}>{dateLabel(entry.date)}</time> · {money(entry.amount, currency)}</small>
                  <small>{source}</small>
                </button>
                {entry.voided && <span className="tag">Voided</span>}
                {activeSplit && <small className={styles.compact}>Paid&nbsp;{money(paid, currency)} · Share&nbsp;{money(share, currency)}</small>}
                {activeSplit && oneOff > 0 && <small>Share includes {money(oneOff, currency)} for one-off guests</small>}
                {activeSplit && adjustment !== 0 && <small>Rounding adjustment: {signedMoney(adjustment, currency)}</small>}
              </th>
              <td className={styles.split}>{activeSplit ? money(paid, currency) : '—'}</td>
              <td className={styles.split}>{activeSplit ? money(share, currency) : '—'}</td>
              <td className={tone(impact)}>{signedMoney(impact, currency)}</td>
              <td className={tone(balance)}>
                <strong>{money(Math.abs(balance), currency)}</strong>
                <small>{status(balance)}</small>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </> : <p className={`subtle ${styles.guide}`}>No expenses or payments for this member yet.</p>}
    </div>
  </div>;
}
