import { useState } from 'react';
import { Download, Plus, ReceiptIndianRupee } from 'lucide-react';
import type { SharedClient } from '../../client/shared';
import type { Expense, Group, PersonalEntry, Save } from '../../contracts/ledger';
import { personalCsv } from '../../domain/csv';
import { dateLabel } from '../../domain/dates';
import { money } from '../../domain/money';
import { Avatar } from '../../ui/elements';
import { UpiHandoff } from '../balances/upi';
import { SearchFilters } from '../insights/filters';
import { emptyFilters, filterPersonal, isFiltering } from '../insights/model';
import { Schedule } from '../schedule';
import styles from './personal.module.css';

const outstanding = (list: PersonalEntry[]) => list.filter(entry => !entry.settledAt)
  .reduce((sum, entry) => sum + entry.amount, 0);
const byDate = (list: PersonalEntry[]) => [...list]
  .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

export function PersonalLedger({ personal, add, inspect, groups = [], accountId, repeat, client }: {
  personal: PersonalEntry[]; add: (direction: PersonalEntry['direction']) => void; inspect: (entry: PersonalEntry) => void;
  groups?: Group[]; accountId?: string; client?: SharedClient;
  repeat?: (group: Group, expense: Expense, onPosted?: () => void) => void;
}) {
  const [filters, setFilters] = useState(emptyFilters);
  const allExpenses = byDate(personal.filter(entry => entry.direction === 'spent'));
  const spent = allExpenses.reduce((sum, entry) => sum + entry.amount, 0);
  const allLent = personal.filter(entry => entry.direction === 'lent');
  const allOwed = personal.filter(entry => entry.direction === 'owed');
  const open = (list: PersonalEntry[]) => list.filter(entry => !entry.settledAt).length;
  const people = [...new Set(personal.flatMap(entry => entry.person ? [entry.person] : []))];
  const visible = filterPersonal(personal, filters);
  function exportCsv() {
    const url = URL.createObjectURL(new Blob([personalCsv(visible)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'splitdvide-personal.csv'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  const expenses = byDate(visible.filter(entry => entry.direction === 'spent'));
  const lent = byDate(visible.filter(entry => entry.direction === 'lent'));
  const owed = byDate(visible.filter(entry => entry.direction === 'owed'));
  return <>
    <section className={`personal-summary ${styles.totals}`} aria-label="Personal totals">
      <div className={`panel ${styles.spent}`}><small>Total spent</small><strong>{money(spent)}</strong>
        <span>{allExpenses.length} {allExpenses.length === 1 ? 'expense' : 'expenses'} · All time</span></div>
      <div className="panel"><small>To collect</small><strong>{money(outstanding(allLent))}</strong>
        <span>{open(allLent) ? `${open(allLent)} open` : 'Nothing pending'}</span></div>
      <div className="panel"><small>To pay</small><strong>{money(outstanding(allOwed))}</strong>
        <span>{open(allOwed) ? `${open(allOwed)} open` : 'Nothing pending'}</span></div>
    </section>
    <button className="primary wide personal-add" onClick={() => add('spent')}><Plus/>Add record</button>
    {repeat && <Schedule groups={groups} personal={personal} accountId={accountId} client={client} repeat={repeat} inspect={inspect}/>}
    <SearchFilters people={people} value={filters} change={setFilters} count={visible.length}/>
    <div className="actions"><button type="button" className="text-action" onClick={exportCsv}><Download size={17}/>Export CSV</button></div>
    {isFiltering(filters) && !visible.length ? <p className="empty">No matching personal records.</p> : <>
      <Section title="Personal expenses" note="Only you" entries={expenses} empty="No personal expenses yet."
        add={() => add('spent')} inspect={inspect}/>
      <Section title="Money lent" note="They owe you" entries={lent} empty="Nothing lent tracked yet."
        add={() => add('lent')} inspect={inspect}/>
      <Section title="Money owed" note="You owe them" entries={owed} empty="Nothing owed tracked yet."
        add={() => add('owed')} inspect={inspect}/>
    </>}
  </>;
}

function Section({ title, note, entries, empty, add, inspect }: {
  title: string; note: string; entries: PersonalEntry[]; empty: string;
  add: () => void; inspect: (entry: PersonalEntry) => void;
}) {
  return <section className="personal-section" aria-label={title}>
    <div className="section-head"><h2>{title}</h2><span className="subtle">{note}</span></div>
    {entries.length ? <div className="panel">{entries.map(entry =>
      <RecordRow key={entry.id} entry={entry} inspect={inspect}/>)}</div>
      : <div className="empty items-center">{empty} <button className="text-action" onClick={add}>Add one</button></div>}
  </section>;
}

function RecordIcon({ entry }: { entry: PersonalEntry }) {
  return entry.direction === 'spent'
    ? <span className={styles.receipt}><ReceiptIndianRupee aria-hidden size={20}/></span>
    : <Avatar name={entry.person ?? ''}/>;
}

function RecordRow({ entry, inspect }: { entry: PersonalEntry; inspect: (entry: PersonalEntry) => void }) {
  const expense = entry.direction === 'spent';
  const settled = !!entry.settledAt;
  const lent = entry.direction === 'lent';
  return <button className={`row ${settled ? 'settled' : ''}`} onClick={() => inspect(entry)}>
    <RecordIcon entry={entry}/>
    <span className="row-content">
      <strong>{expense ? entry.reason : entry.person}{' '}{entry.tag && <span className="tag">{entry.tag}</span>}</strong>
      <small>{expense ? entry.category : entry.reason} · {dateLabel(entry.date)}
        {entry.dueDate && !settled ? ` · due ${dateLabel(entry.dueDate)}` : ''}</small>
    </span>
    <span className={`balance ${settled || expense ? '' : lent ? 'credit' : 'debit'}`}>
      <small>{expense ? 'Spent' : settled ? 'Settled' : lent ? 'To collect' : 'To pay'}</small>
      <strong>{money(entry.amount)}</strong>
    </span>
  </button>;
}

export function RecordDetail({ entry, save, edit, remove }: {
  entry: PersonalEntry; save: Save; edit: () => void; remove: () => void;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lent = entry.direction === 'lent';
  const expense = entry.direction === 'spent';
  async function settle() {
    setBusy(true);
    setError('');
    try {
      await save({ type: 'settlePersonal', id: entry.id, version: entry.version, settled: !entry.settledAt });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save. Your record is unchanged.');
    } finally {
      setBusy(false);
    }
  }
  return <div className="sheet-body">
    <RecordIcon entry={entry}/>
    <h3>{money(entry.amount)} {expense ? 'spent' : lent ? 'lent to' : 'owed to'} {entry.person}
      {entry.settledAt && <span className="tag">Settled</span>}</h3>
    <p className="subtle">{entry.reason}</p>
    <ul>
      <li className="line">Category<strong>{entry.category}</strong></li>
      {entry.tag && <li className="line">Tag<strong>{entry.tag}</strong></li>}
      <li className="line">Date<strong>{dateLabel(entry.date)}</strong></li>
      {entry.dueDate && <li className="line">Due<strong>{dateLabel(entry.dueDate)}</strong></li>}
      {!expense && <li className="line">Status<strong>{entry.settledAt ? 'Settled' : lent ? 'To collect' : 'To pay'}</strong></li>}
    </ul>
    {entry.direction === 'owed' && !entry.settledAt && entry.person && <UpiHandoff name={entry.person} amount={entry.amount}/>}
    {error && <p role="alert" className="error">{error}</p>}
    <div className="row-actions">
      {!expense && <button className="primary" disabled={busy} onClick={() => void settle()}>
        {entry.settledAt ? 'Reopen' : lent ? 'Mark received' : 'Mark paid'}
      </button>}
      <button className={expense ? 'primary' : 'secondary'} disabled={busy} onClick={edit}>Edit record</button>
      <button className="secondary danger" disabled={busy} onClick={remove}>Delete record</button>
    </div>
  </div>;
}
