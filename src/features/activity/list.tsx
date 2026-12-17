import { useState } from 'react';
import { Copy } from 'lucide-react';
import type { ExpenseRevision, Group, Entry, Expense, PaymentEntry } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { expenseRevisions } from '../../domain/expense';
import { change, money } from '../../domain/money';
import { EntryIcon, who } from '../../ui/elements';
import { AttachmentList } from '../expenses/attachments';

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
    const corrections = entry.kind === 'expense' ? expenseRevisions(entry).length - 1 : 0;
    const title = payment ? `${who(group, entry.from)} paid ${who(group, entry.to)}` : entry.description;
    return <button key={entry.id} className="row activity-row" onClick={() => inspect(group, entry)}>
      <EntryIcon entry={entry}/>
      <span className="row-content"><strong>{title}{' '}
        {entry.voided && <span className="tag">Voided</span>}
        {entry.kind === 'expense' && !entry.voided && corrections > 0 && <span className="tag">Corrected</span>}
        {entry.kind === 'expense' && !entry.voided && (entry.guests?.length ?? 0) > 0 && <span className="tag">One-off</span>}
        {entry.kind === 'expense' && !entry.voided && (entry.attachments?.length ?? 0) > 0 && <span className="tag">Receipt</span>}
      </strong><small>
        {detail ? (payment ? 'Payment' : `${who(group, entry.payerId)} paid ${money(entry.amount)}`) : group.name} · {dateLabel(entry.date)}
        {entry.voided ? ' · no longer counts' : ''}
      </small></span>
      {payment ? <span className="balance"><small>{entry.voided ? 'Voided' : 'Payment'}</small>
        {entry.voided ? <s>{money(entry.amount)}</s> : <strong>{money(entry.amount)}</strong>}</span> :
        entry.voided ? <span className="balance"><small>Voided</small><s>{money(entry.amount)}</s></span> :
        <span className={`balance ${net > 0 ? 'credit' : net < 0 ? 'debit' : ''}`}>
          <small>{net > 0 ? 'You lent' : net < 0 ? 'You borrowed' : 'No change'}</small><strong>{money(Math.abs(net))}</strong>
        </span>}
    </button>;
  })}</div>;
}

const when = (at: string) => new Date(at).toLocaleString('en-IN',
  { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function shareKey(shares: ExpenseRevision['shares']) {
  return [...shares].sort((a, b) => a.memberId.localeCompare(b.memberId)).map(s => `${s.memberId}:${s.amount}`).join(',');
}

function describe(group: Group, before: ExpenseRevision | undefined, after: ExpenseRevision) {
  if (after.action === 'voided') return `Removed from balances: ${after.reason}`;
  if (!before) return `${money(after.amount)} · ${who(group, after.payerId)} paid`;
  const parts: string[] = [];
  if (before.amount !== after.amount) parts.push(`amount ${money(before.amount)} → ${money(after.amount)}`);
  if (before.description !== after.description) parts.push(`name “${after.description}”`);
  if (before.date !== after.date) parts.push(`date ${dateLabel(after.date)}`);
  if (before.payerId !== after.payerId) parts.push(`paid by ${who(group, after.payerId)}`);
  if (before.method !== after.method) parts.push(after.method === 'equal' ? 'equal split' : 'exact split');
  if (shareKey(before.shares) !== shareKey(after.shares)) parts.push('shares');
  if (JSON.stringify(before.guests ?? []) !== JSON.stringify(after.guests ?? [])) parts.push('one-off people');
  const attachmentKey = (items: { id: string }[] | null | undefined) => (items ?? []).map(item => item.id).sort().join(',');
  if (attachmentKey(before.attachments) !== attachmentKey(after.attachments)) parts.push('receipts');
  return parts.length ? `Changed ${parts.join(', ')}` : 'No visible change';
}

export function EntryDetail({ group, entry, repeat, edit, voidEntry, voidPayment, togglePaid, readAttachment }: {
  group: Group; entry: Entry; repeat: (expense: Expense) => void;
  edit?: (expense: Expense) => void; voidEntry?: (expense: Expense) => void;
  voidPayment?: (payment: PaymentEntry) => void;
  togglePaid?: (group: Group, expense: Expense, guestId: string, paid: boolean) => Promise<void>;
  readAttachment?: (id: string) => Promise<Blob>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revisions = entry.kind === 'expense' ? expenseRevisions(entry) : [];
  const manage = entry.kind === 'expense' && entry.creatorId === group.viewerId && !entry.voided;
  const paymentManage = entry.kind === 'payment' && entry.creatorId === group.viewerId && !entry.voided;
  return <div className="sheet-body">
    <EntryIcon entry={entry}/>
    <h3>{entry.kind === 'expense' ? entry.description : 'Payment'} · {money(entry.amount)}{' '}
      {entry.voided && <span className="tag">Voided</span>}</h3>
    <p className="subtle">{group.name} · {dateLabel(entry.date)}</p>
    {entry.kind === 'expense' ? <>
      <p>{who(group, entry.payerId)} paid {money(entry.amount)} · {entry.method === 'equal' ? 'Equal split' : 'Exact split'}</p>
      <ul aria-label="Shares">{entry.shares.map(s => <li className="line" key={s.memberId}>{who(group, s.memberId)} <strong>{money(s.amount)}</strong></li>)}</ul>
      {!!(entry.guests?.length) && <section aria-label="One-off people">
        <h4>One-off people</h4>
        <ul>{entry.guests.map(person => {
          const canToggle = entry.creatorId === group.viewerId || entry.payerId === group.viewerId;
          return <li className="line" key={person.id}>
            <span className="row-content"><strong>{person.name} <span className="tag">Not in group</span></strong>
              <small>{person.paidAt ? 'Paid back' : 'Not paid yet'} · fronted by {who(group, entry.payerId)}</small></span>
            <span className="guest-actions"><strong>{money(person.amount)}</strong>
              {canToggle && togglePaid && <button className="secondary" disabled={busy} onClick={async () => {
                setBusy(true);
                setError('');
                try { await togglePaid(group, entry, person.id, !person.paidAt); }
                catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save.'); }
                finally { setBusy(false); }
              }}>{person.paidAt ? 'Mark unpaid' : 'Mark paid'}</button>}
            </span>
          </li>;
        })}</ul>
      </section>}
      {error && <p role="alert" className="error">{error}</p>}
      <AttachmentList attachments={entry.attachments ?? []} read={readAttachment}/>
      {entry.voided && <p className="warning" role="status">Voided by {who(group, entry.voided.by)}: {entry.voided.reason}. It no longer affects balances or suggestions.</p>}
      {revisions.length > 1 && <section className="history" aria-label="Change history">
        <h4>History</h4>
        <ol>{revisions.map((revision, index) => <li key={revision.version}>
          <span className="row-content">
            <strong>{revision.action === 'created' ? 'Added' : revision.action === 'revised' ? 'Revised' : 'Voided'}</strong>
            <small>{who(group, revision.actorId)} · {when(revision.at)}</small>
          </span>
          <span className="subtle">{describe(group, revisions[index - 1], revision)}</span>
        </li>)}</ol>
      </section>}
      <div className="row-actions">
        <button className="secondary" onClick={() => repeat(entry)}><Copy size={18}/> Repeat expense</button>
        {manage && edit && <button className="secondary" onClick={() => edit(entry)}>Edit expense</button>}
        {manage && voidEntry && <button className="secondary danger" onClick={() => voidEntry(entry)}>Void expense</button>}
      </div>
    </> : <>
      <p>{who(group, entry.from)} paid {who(group, entry.to)} {money(entry.amount)}.</p>
      {entry.settlementId && <p className="hint">Recorded through the group leader.</p>}
      {entry.voided && <p className="warning" role="status">Voided by {who(group, entry.voided.by)}: {entry.voided.reason}. It no longer affects balances.</p>}
      {paymentManage && voidPayment && <div className="row-actions">
        <button className="secondary danger" onClick={() => voidPayment(entry)}>Void payment</button>
      </div>}
    </>}
  </div>;
}
