import { useState } from 'react';
import { Bell, X } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import { expenseUpdates, shareChanges } from '../../domain/expense-edits';
import { money } from '../../domain/money';
import { balanceText, who } from '../../ui/elements';
import type { Inspect } from './list';

type Update = ReturnType<typeof expenseUpdates>[number];

function difference(before: number, after: number) {
  const delta = after - before;
  return delta ? `${delta > 0 ? '+' : '−'}${money(Math.abs(delta))}` : 'no change';
}

function UpdateSummary({ update }: { update: Update }) {
  const { group, expense, edit: { at, before }, after, impact } = update;
  const changes = shareChanges(before, after);
  const own = changes.find(s => s.memberId === group.viewerId);
  return <div className="min-w-0 grow">
    <strong>{who(group, expense.creatorId)} edited {after.description}</strong>
    <p className="subtle">{group.name} · <time dateTime={at}>{new Date(at).toLocaleString('en-IN', {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    })}</time></p>
    {before.payerId !== after.payerId && <p>Paid by: {who(group, before.payerId)} → {who(group, after.payerId)}</p>}
    {before.amount !== after.amount && <p>Bill: {money(before.amount)} → {money(after.amount)} ({difference(before.amount, after.amount)})</p>}
    {own && <p>Your share: {money(own.before)} → {money(own.after)} ({difference(own.before, own.after)})</p>}
    <p>Group balance at edit: {difference(impact.before, impact.after)} · {balanceText(impact.after)}{impact.after !== 0 && ` ${money(Math.abs(impact.after))}`}</p>
    <details className="mt-1">
      <summary className="cursor-pointer font-semibold">What changed</summary>
      {before.description !== after.description && <p>{before.description} → {after.description}</p>}
      {before.category !== after.category && <p>Category: {before.category} → {after.category}</p>}
      {before.date !== after.date && <p>Date: {before.date} → {after.date}</p>}
      {before.method !== after.method && <p>Split: {before.method} → {after.method}</p>}
      <ul>{changes.map(s => <li key={s.memberId} className="wrap-anywhere">
        {who(group, s.memberId)}: {money(s.before)} → {money(s.after)} ({difference(s.before, s.after)})
      </li>)}</ul>
      <p className="hint">Recorded payments haven’t changed.</p>
    </details>
  </div>;
}

function noticeId({ group, expense, version }: Update) {
  return `${group.id}:${group.viewerId}:${expense.id}:${version}`;
}

export function ExpenseUpdates({ groups, inspect, all }: { groups: Group[]; inspect: Inspect; all: boolean }) {
  const updates = expenseUpdates(groups);
  const [dismissed, dismiss] = useState(() => {
    try { return localStorage.getItem('splitdvide:last-edit-seen'); } catch { return null; }
  });
  const latest = updates[0];
  const visible = all ? updates : latest && noticeId(latest) !== dismissed ? [latest] : [];
  return <section aria-label="Expense updates" aria-live="polite">
    {!!visible.length && <div className="panel mb-5">
      {all && <h2 className="px-4 pt-4">Expense updates</h2>}
      {visible.map(update => <div className="row !items-start" key={noticeId(update)}>
        <Bell size={18} className="shrink-0 mt-1" aria-hidden="true"/>
        <div className="min-w-0 grow">
          <UpdateSummary update={update}/>
          <button className="text-action" onClick={() => inspect(update.group, update.expense)}>View expense</button>
        </div>
        {!all && <button className="icon-button" aria-label="Dismiss update" onClick={() => {
          const id = noticeId(update);
          dismiss(id);
          try { localStorage.setItem('splitdvide:last-edit-seen', id); } catch { /* Session only. */ }
        }}><X size={18}/></button>}
      </div>)}
    </div>}
  </section>;
}
