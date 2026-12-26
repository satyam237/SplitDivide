import { Copy, Pencil } from 'lucide-react';
import type { Group, Entry, Expense, Payment } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { change, money, positions } from '../../domain/money';
import { coverage, EntryIcon, who } from '../../ui/elements';

export type Inspect = (group: Group, entry: Entry) => void;

function latest(entry: Entry) {
  return (entry.kind === 'expense' && entry.edits?.at(-1)?.at) || entry.createdAt;
}

export function Activity({ groups, inspect, limit, detail = false }: {
  groups: Group[]; inspect: Inspect; limit?: number; detail?: boolean;
}) {
  const items = groups.flatMap(group => group.entries.map(entry => ({ group, entry })))
    .sort((a, b) => latest(b.entry).localeCompare(latest(a.entry))).slice(0, limit);
  if (!items.length) return <p className="empty">No expenses yet. Add the first bill to get started.</p>;
  return <div className="panel">{items.map(({ group, entry }) => {
    const net = change(entry, group.viewerId);
    const payment = entry.kind === 'payment';
    const title = payment ? `${who(group, entry.from)} paid ${who(group, entry.to)}` : entry.description;
    return <button key={entry.id} className="row activity-row" onClick={() => inspect(group, entry)}>
      <EntryIcon entry={entry}/>
      <span className="row-content"><strong>{title}</strong>
        {payment && entry.allocations && <small>{coverage(group, entry)}</small>}
        <small>
        {detail ? (payment ? 'Payment' : `${who(group, entry.payerId)} paid ${money(entry.amount)}`) : group.name} · {dateLabel(entry.date)}{entry.version > 1 && ' · Edited'}
      </small></span>
      {payment ? <span className="balance"><small>Payment</small><strong>{money(entry.amount)}</strong></span> :
        <span className={`balance ${net > 0 ? 'credit' : net < 0 ? 'debit' : ''}`}>
          <small>{net > 0 ? 'You lent' : net < 0 ? 'You borrowed' : 'No change'}</small><strong>{money(Math.abs(net))}</strong>
        </span>}
    </button>;
  })}</div>;
}

export function EntryDetail({ group, entry, repeat, edit, pay }: {
  group: Group; entry: Entry; repeat: (expense: Expense) => void; edit: (expense: Expense) => void;
  pay: (payment: Payment) => void;
}) {
  const balances = new Map(positions(group).map(m => [m.id, m.net]));
  return <div className="sheet-body">
    <EntryIcon entry={entry}/>
    <h3>{entry.kind === 'expense' ? entry.description : 'Payment'} · {money(entry.amount)}</h3>
    <p className="subtle">{group.name} · {dateLabel(entry.date)}</p>
    {entry.kind === 'expense' ? <>
      <p>{who(group, entry.payerId)} paid {money(entry.amount)} · {entry.method === 'equal' ? 'Equal split' : 'Exact split'}</p>
      <ul>{entry.shares.map(s => {
        const to = entry.payerId;
        const amount = Math.min(s.amount, -(balances.get(s.memberId) ?? 0), balances.get(to) ?? 0);
        return <li className="line" key={s.memberId}>
          <div>{who(group, s.memberId)}
            {amount > 0 && to !== group.viewerId && s.memberId !== group.viewerId &&
              <button className="text-action" onClick={() => pay({ from: s.memberId, to, amount })}>Pay on behalf</button>}
          </div>
          <strong><span className="sr-only"> </span>{money(s.amount)}</strong>
        </li>;
      })}</ul>
      {entry.creatorId === group.viewerId && <button className="primary wide" onClick={() => edit(entry)}><Pencil size={18}/> Edit expense</button>}
      <button className="secondary wide" onClick={() => repeat(entry)}><Copy size={18}/> Repeat expense</button>
    </> : <>
      <p>{who(group, entry.from)} paid {who(group, entry.to)} {money(entry.amount)}.</p>
      {entry.allocations && <div>
        <h3>Balances reduced</h3>
        <ul>{entry.allocations.map(part => <li key={part.memberId} className="line">
          {part.memberId === entry.from ? 'Sender’s own share' : `On behalf of ${who(group, part.memberId)}`}
          <strong>{money(part.amount)}</strong>
        </li>)}</ul>
      </div>}
    </>}
  </div>;
}
