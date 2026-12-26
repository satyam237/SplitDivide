import { useState } from 'react';
import { Copy } from 'lucide-react';
import type { ExpenseRevision, Group, Entry, Expense, PaymentEntry } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { expenseRevisions } from '../../domain/expense';
import { change, expensePayers, money, roundingAdjustment } from '../../domain/money';
import { chronologicalEntries, earlierPayments } from '../../domain/money/earlier-payments';
import { EntryIcon, who } from '../../ui/elements';
import { AttachmentList } from '../expenses/attachments';

export type Inspect = (group: Group, entry: Entry) => void;

const methodLabel = (method: Expense['method']) =>
  method === 'equal' ? 'Equal split' : method === 'exact' ? 'Exact split' : method === 'percent' ? 'Percentage split' : 'Share split';

function paidBy(group: Group, entry: Expense) {
  const payers = expensePayers(entry);
  if (payers.length <= 1) return who(group, entry.payerId);
  return payers.map(part => who(group, part.memberId)).join(' and ');
}

export function Activity({ groups, inspect, limit, detail = false }: {
  groups: Group[]; inspect: Inspect; limit?: number; detail?: boolean;
}) {
  const [shown, setShown] = useState(20);
  // The group timeline follows the money; recent activity follows recording time.
  const items = groups.flatMap(group => (detail ? chronologicalEntries(group).reverse() : group.entries)
    .map(entry => ({ group, entry })));
  if (!detail) items.sort((a, b) => b.entry.createdAt.localeCompare(a.entry.createdAt));
  const visible = items.slice(0, limit ?? shown);
  if (!items.length) return <p className="empty">No expenses yet. Add the first bill to get started.</p>;
  return <><div className="panel">{visible.map(({ group, entry }) => {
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
        {detail ? (payment ? 'Payment' : `${paidBy(group, entry)} paid ${money(entry.amount, group.currency)}`) : group.name} · {dateLabel(entry.date)}
        {entry.voided ? ' · no longer counts' : ''}
      </small></span>
      {payment ? <span className="balance"><small>{entry.voided ? 'Voided' : 'Payment'}</small>
        {entry.voided ? <s>{money(entry.amount, group.currency)}</s> : <strong>{money(entry.amount, group.currency)}</strong>}</span> :
        entry.voided ? <span className="balance"><small>Voided</small><s>{money(entry.amount, group.currency)}</s></span> :
        <span className={`balance ${net > 0 ? 'credit' : net < 0 ? 'debit' : ''}`}>
          <small>{net > 0 ? 'You lent' : net < 0 ? 'You borrowed' : 'No change'}</small><strong>{money(Math.abs(net), group.currency)}</strong>
        </span>}
    </button>;
  })}</div>
    {!limit && items.length > visible.length && <button className="secondary mt-3" onClick={() => setShown(value => value + 20)}>
      Show older entries ({items.length - visible.length} more)
    </button>}</>;
}

const when = (at: string) => new Date(at).toLocaleString('en-IN',
  { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function shareKey(shares: ExpenseRevision['shares']) {
  return [...shares].sort((a, b) => a.memberId.localeCompare(b.memberId)).map(s => `${s.memberId}:${s.amount}`).join(',');
}

function describe(group: Group, before: ExpenseRevision | undefined, after: ExpenseRevision) {
  if (after.action === 'voided') return `Removed from balances: ${after.reason}`;
  if (!before) return `${money(after.amount, group.currency)} · ${who(group, after.payerId)} paid`;
  const parts: string[] = [];
  if (before.amount !== after.amount) parts.push(`amount ${money(before.amount, group.currency)} → ${money(after.amount, group.currency)}`);
  if (before.description !== after.description) parts.push(`name “${after.description}”`);
  if (before.date !== after.date) parts.push(`date ${dateLabel(after.date)}`);
  if (before.payerId !== after.payerId) parts.push(`paid by ${who(group, after.payerId)}`);
  if (before.method !== after.method) parts.push(methodLabel(after.method).toLowerCase());
  if ((before.rounding ?? 'none') !== (after.rounding ?? 'none')) {
    parts.push(after.rounding && after.rounding !== 'none' ? `rounding ${after.rounding}` : 'rounding off');
  }
  if (shareKey(before.shares) !== shareKey(after.shares)) parts.push('shares');
  if (JSON.stringify(before.guests ?? []) !== JSON.stringify(after.guests ?? [])) parts.push('one-off people');
  const attachmentKey = (items: { id: string }[] | null | undefined) => (items ?? []).map(item => item.id).sort().join(',');
  if (attachmentKey(before.attachments) !== attachmentKey(after.attachments)) parts.push('receipts');
  return parts.length ? `Changed ${parts.join(', ')}` : 'No visible change';
}

export function EntryDetail({ group, entry, repeat, edit, voidEntry, voidPayment, recordEarlier, togglePaid, readAttachment }: {
  group: Group; entry: Entry; repeat: (expense: Expense) => void;
  edit?: (expense: Expense) => void; voidEntry?: (expense: Expense) => void;
  voidPayment?: (payment: PaymentEntry) => void;
  recordEarlier: (beforeExpenseId: string) => void;
  togglePaid?: (group: Group, expense: Expense, guestId: string, paid: boolean) => Promise<void>;
  readAttachment?: (id: string) => Promise<Blob>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revisions = entry.kind === 'expense' ? expenseRevisions(entry) : [];
  const adjustment = entry.kind === 'expense' ? roundingAdjustment(entry) : 0;
  const manage = entry.kind === 'expense' && entry.creatorId === group.viewerId && !entry.voided;
  const paymentManage = entry.kind === 'payment' && entry.creatorId === group.viewerId && !entry.voided;
  const options = entry.kind === 'expense' && !entry.voided ? earlierPayments(group) : [];
  const afterThis = options.find(option => option.after.id === entry.id);
  const beforeThis = options.find(option => option.before.id === entry.id);
  const cutoff = entry.kind === 'payment' && entry.beforeExpenseId
    ? group.entries.find(e => e.kind === 'expense' && e.id === entry.beforeExpenseId) : null;
  return <div className="sheet-body">
    <EntryIcon entry={entry}/>
    <h3>{entry.kind === 'expense' ? entry.description : 'Payment'} · {money(entry.amount, group.currency)}{' '}
      {entry.voided && <span className="tag">Voided</span>}</h3>
    <p className="subtle">{group.name} · {dateLabel(entry.date)}</p>
    {entry.kind === 'expense' ? <>
      <p>{paidBy(group, entry)} paid {money(entry.amount, group.currency)} · {methodLabel(entry.method)}
        {entry.rounding && entry.rounding !== 'none' && ` · Rounded ${entry.rounding}`}</p>
      <ul aria-label="Shares">{entry.shares.map(s => <li className="line" key={s.memberId}>{who(group, s.memberId)} <strong>{money(s.amount, group.currency)}</strong></li>)}</ul>
      {adjustment !== 0 && <p className="hint">
        Rounded total: {money(entry.amount + adjustment, group.currency)}.
        {' '}Rounding adjustment ({who(group, entry.payerId)}): {adjustment > 0 ? '+' : ''}{money(adjustment, group.currency)}.
      </p>}
      {!!(entry.payers?.length && entry.payers.length > 1) && <ul aria-label="Payers">{entry.payers.map(part =>
        <li className="line" key={part.memberId}>{who(group, part.memberId)} paid <strong>{money(part.amount, group.currency)}</strong></li>)}</ul>}
      {!!(entry.items?.length) && <section aria-label="Receipt items"><h4>Receipt items</h4>
        <ul>{entry.items.map((item, index) => <li className="line" key={`${item.name}-${index}`}>
          <span className="row-content"><strong>{item.name}</strong>
            <small>{item.memberIds?.length ? item.memberIds.map(id => who(group, id)).join(', ') : 'Unassigned'}</small></span>
          <strong>{money(item.amount, group.currency)}</strong></li>)}</ul></section>}
      {!!(entry.guests?.length) && <section aria-label="One-off people">
        <h4>One-off people</h4>
        <ul>{entry.guests.map(person => {
          const canToggle = entry.creatorId === group.viewerId || entry.payerId === group.viewerId;
          return <li className="line" key={person.id}>
            <span className="row-content"><strong>{person.name} <span className="tag">Not in group</span></strong>
              <small>{person.paidAt ? 'Paid back' : 'Not paid yet'} · fronted by {who(group, entry.payerId)}</small></span>
            <span className="guest-actions"><strong>{money(person.amount, group.currency)}</strong>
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
      {afterThis ? <div className="line">
        <span>Paid before <strong>{afterThis.before.description}</strong>?</span>
        <button className="secondary shrink-0" type="button" aria-label={`Mark paid before ${afterThis.before.description}`} onClick={() => recordEarlier(afterThis.before.id)}>Mark paid</button>
      </div> : beforeThis && <button type="button" className="secondary" onClick={() => recordEarlier(entry.id)}>
        Record payment before this expense
      </button>}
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
      <p>{who(group, entry.from)} paid {who(group, entry.to)} {money(entry.amount, group.currency)}.</p>
      {cutoff?.kind === 'expense' && <p className="hint">Paid before {cutoff.description} · Recorded {when(entry.createdAt)}</p>}
      {entry.settlementId && <p className="hint">Recorded through the group leader.</p>}
      {entry.voided && <p className="warning" role="status">Voided by {who(group, entry.voided.by)}: {entry.voided.reason}. It no longer affects balances.</p>}
      {paymentManage && voidPayment && <div className="row-actions">
        <button className="secondary danger" onClick={() => voidPayment(entry)}>Void payment</button>
      </div>}
    </>}
  </div>;
}
