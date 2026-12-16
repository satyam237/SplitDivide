import { Copy } from 'lucide-react';
import type { Group, Entry, Expense } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { change, money } from '../../domain/money';
import { EntryIcon, who } from '../../ui/elements';

export type Inspect = (group: Group, entry: Entry) => void;

export function Activity({ groups, inspect, limit, detail = false }: {
  groups: Group[]; inspect: Inspect; limit?: number; detail?: boolean;
}) {
  const items = groups.flatMap(group => group.entries.map(entry => ({ group, entry })))
    .sort((a, b) => b.entry.createdAt.localeCompare(a.entry.createdAt)).slice(0, limit);
  if (!items.length) return <p className="empty">No expenses yet. Add the first bill to get started.</p>;
  return <div className="panel">{items.map(({ group, entry }) => {
    const net = change(entry, group.viewerId);
    const payment = entry.kind === 'payment';
    const title = payment ? `${who(group, entry.from)} paid ${who(group, entry.to)}` : entry.description;
    return <button key={entry.id} className="row activity-row" onClick={() => inspect(group, entry)}>
      <EntryIcon entry={entry}/>
      <span className="row-content"><strong>{title}</strong><small>
        {detail ? (payment ? 'Payment' : `${who(group, entry.payerId)} paid ${money(entry.amount)}`) : group.name} · {dateLabel(entry.date)}
      </small></span>
      {payment ? <span className="balance"><small>Payment</small><strong>{money(entry.amount)}</strong></span> :
        <span className={`balance ${net > 0 ? 'credit' : net < 0 ? 'debit' : ''}`}>
          <small>{net > 0 ? 'You lent' : net < 0 ? 'You borrowed' : 'No change'}</small><strong>{money(Math.abs(net))}</strong>
        </span>}
    </button>;
  })}</div>;
}

export function EntryDetail({ group, entry, repeat }: { group: Group; entry: Entry; repeat: (expense: Expense) => void }) {
  return <div className="sheet-body">
    <EntryIcon entry={entry}/>
    <h3>{entry.kind === 'expense' ? entry.description : 'Payment'} · {money(entry.amount)}</h3>
    <p className="subtle">{group.name} · {dateLabel(entry.date)}</p>
    {entry.kind === 'expense' ? <>
      <p>{who(group, entry.payerId)} paid {money(entry.amount)} · {entry.method === 'equal' ? 'Equal split' : 'Exact split'}</p>
      <ul>{entry.shares.map(s => <li className="line" key={s.memberId}>{who(group, s.memberId)} <strong>{money(s.amount)}</strong></li>)}</ul>
      <button className="secondary wide" onClick={() => repeat(entry)}><Copy size={18}/> Repeat expense</button>
    </> : <p>{who(group, entry.from)} paid {who(group, entry.to)} {money(entry.amount)}.</p>}
  </div>;
}
