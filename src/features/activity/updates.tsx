'use client';

import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import type { Group } from '../../contracts/ledger';
import { expenseNotices, noticeKey, unreadNotices, type ExpenseNotice } from '../../domain/expense-notices';
import { money } from '../../domain/money';
import { who } from '../../ui/elements';
import type { Inspect } from './list';

const seenKey = 'splitdvide:expense-notices-seen';

function signedMoney(amount: number, currency: string) {
  return `${amount > 0 ? '+' : amount < 0 ? '−' : ''}${money(Math.abs(amount), currency)}`;
}

function difference(before: number, after: number, currency: string) {
  return signedMoney(after - before, currency);
}

function NoticeBody({ notice }: { notice: ExpenseNotice }) {
  const { group, revision, before, shareChanges, payerChanges, balanceImpact, paidBalance } = notice;
  const currency = group.currency;
  const ownShare = shareChanges.find(part => part.memberId === group.viewerId);
  return <div className="min-w-0 grow">
    <strong>{who(group, notice.actorId)} edited {revision.description}</strong>
    <p className="subtle">{group.name} · <time dateTime={notice.at}>{new Date(notice.at).toLocaleString('en-IN', {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
    })}</time></p>
    {notice.amountBefore !== notice.amountAfter && <p>
      Bill: {money(notice.amountBefore, currency)} → {money(notice.amountAfter, currency)}
      {' '}({difference(notice.amountBefore, notice.amountAfter, currency)})
    </p>}
    {ownShare && <p>
      Your share: {money(ownShare.before, currency)} → {money(ownShare.after, currency)}
      {' '}({difference(ownShare.before, ownShare.after, currency)})
    </p>}
    {paidBalance ? <p>Your balance on this expense after recorded payments:
      {' '}{signedMoney(paidBalance.before, currency)} → {signedMoney(paidBalance.after, currency)}</p>
      : <p>Your balance impact: {signedMoney(balanceImpact, currency)}</p>}
    <details className="mt-1">
      <summary className="cursor-pointer font-semibold">View split changes</summary>
      {before.description !== revision.description && <p>{before.description} → {revision.description}</p>}
      {before.date !== revision.date && <p>Date: {before.date} → {revision.date}</p>}
      {before.category !== revision.category && <p>Category: {before.category} → {revision.category}</p>}
      {!!payerChanges.length && <ul aria-label="Payment changes">
        {payerChanges.map(part => <li key={part.memberId} className="wrap-anywhere">
          {who(group, part.memberId)} paid: {money(part.before, currency)} → {money(part.after, currency)}
          {' '}({difference(part.before, part.after, currency)})
        </li>)}
      </ul>}
      {!!shareChanges.length && <ul aria-label="Share changes">
        {shareChanges.map(part => <li key={part.memberId} className="wrap-anywhere">
          {who(group, part.memberId)}: {money(part.before, currency)} → {money(part.after, currency)}
          {' '}({difference(part.before, part.after, currency)})
        </li>)}
      </ul>}
      <p className="hint">Recorded payments are unchanged.</p>
    </details>
  </div>;
}

export function ExpenseUpdates({ groups, inspect, all = false }: {
  groups: Group[]; inspect: Inspect; all?: boolean;
}) {
  const [seen, setSeen] = useState<Record<string, number>>({});
  useEffect(() => {
    let active = true;
    try {
      const stored = JSON.parse(localStorage.getItem(seenKey) ?? '{}');
      if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
        queueMicrotask(() => { if (active) setSeen(stored); });
      }
    } catch { /* Use in-memory acknowledgement if storage is unavailable. */ }
    return () => { active = false; };
  }, []);
  const notices = expenseNotices(groups);
  const visible = all ? notices : unreadNotices(notices, seen).slice(0, 3);
  if (!visible.length) return null;

  function dismiss(notice: ExpenseNotice) {
    const key = noticeKey(notice.group, notice);
    setSeen(previous => {
      if ((previous[key] ?? 0) >= notice.version) return previous;
      const next = { ...previous, [key]: notice.version };
      try { localStorage.setItem(seenKey, JSON.stringify(next)); } catch { /* Session only. */ }
      return next;
    });
  }

  return <section className="panel mb-5" aria-label="Expense updates" aria-live="polite">
    <h2 className="px-4 pt-4">Expense updates</h2>
    {visible.map(notice => <div className="row !items-start" key={`${noticeKey(notice.group, notice)}:${notice.version}`}>
      <Bell size={18} className="mt-1 shrink-0" aria-hidden="true"/>
      <NoticeBody notice={notice}/>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <button className="text-action" onClick={() => inspect(notice.group, notice.expense)}>View expense</button>
        {!all && <button className="icon-button" aria-label={`Dismiss update for ${notice.expense.description}`}
          onClick={() => dismiss(notice)}><X size={18}/></button>}
      </div>
    </div>)}
  </section>;
}
