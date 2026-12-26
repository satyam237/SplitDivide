import { useId, useMemo, useState } from 'react';
import { ChartNoAxesColumn, ChevronDown, ChevronLeft, ChevronRight, Download } from 'lucide-react';
import type { Currency, Group, PersonalEntry } from '../../contracts/ledger';
import { activityCsv } from '../../domain/csv';
import { localDate } from '../../domain/dates';
import { money } from '../../domain/money';
import { Activity, type Inspect } from '../activity/list';
import { SearchFilters } from './filters';
import { emptyFilters, filterActivity, isFiltering, shiftMonth, spendingByMonth } from './model';
import styles from './insights.module.css';

type SpendingProps = { groups: Group[]; personal: PersonalEntry[] };

function monthName(month: string, short = false) {
  return new Date(`${month}-01T12:00:00`).toLocaleDateString('en-IN',
    short ? { month: 'short' } : { month: 'long', year: 'numeric' });
}

function Spending({ groups, personal }: SpendingProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const current = localDate().slice(0, 7);
  const [selected, select] = useState(current);
  const currencies = [...new Set<Currency>(['INR', ...groups.map(group => group.currency ?? 'INR')])];
  const [displayCurrency, setCurrency] = useState<Currency>(() => currencies.find(code => code !== 'INR') ?? 'INR');
  const months = useMemo(() => spendingByMonth(groups, personal, selected, displayCurrency), [groups, personal, selected, displayCurrency]);
  const month = months[5];
  const prior = months[4];
  const delta = month.total - prior.total;
  const peak = Math.max(1, ...months.map(item => item.total));
  const breakdown = Object.entries(month.categories).sort((a, b) => b[1] - a[1]);
  return <section className={`panel ${styles.spending}`} aria-label="Monthly spending">
    <h2><button type="button" className={styles.toggle} aria-expanded={open} aria-controls={id}
      onClick={() => setOpen(value => !value)}>
      <ChartNoAxesColumn aria-hidden="true" size={20}/>
      Monthly spending
      <ChevronDown size={20} aria-hidden="true"/>
    </button></h2>
    <div id={id} className={styles.report} hidden={!open}>
      <div>
        {currencies.length > 1 && <label>Currency
          <select aria-label="Spending currency" value={displayCurrency}
            onChange={event => setCurrency(event.target.value as Currency)}>
            {currencies.map(code => <option key={code}>{code}</option>)}
          </select>
        </label>}
        <div className={styles.month}>
          <button className="icon-button" aria-label="Previous month" onClick={() => select(prior.month)}><ChevronLeft/></button>
          <strong>{monthName(selected)}</strong>
          <button className="icon-button" aria-label="Next month" onClick={() => select(shiftMonth(selected, 1))}><ChevronRight/></button>
        </div>
        <div aria-live="polite" className={styles.amount}>
          <strong>{money(month.total, displayCurrency)}</strong>
          <p className="hint">{delta === 0 ? 'Same as' : `${money(Math.abs(delta), displayCurrency)} ${delta > 0 ? 'more' : 'less'} than`} {monthName(prior.month)}</p>
        </div>
        <div className={styles.trend} role="group" aria-label="Six-month trend">
          {months.map(item => <button key={item.month} type="button"
            aria-label={`Spending for ${monthName(item.month)}, ${money(item.total, displayCurrency)}`}
            aria-pressed={item.month === selected} title={money(item.total, displayCurrency)} onClick={() => select(item.month)}>
            <span style={{ height: `${item.total / peak * 78}px` }}/>
            {monthName(item.month, true)}
          </button>)}
        </div>
        {selected !== current && <button type="button" className="text-action" onClick={() => select(current)}>This month</button>}
      </div>
      <div>
        <h3>By category</h3>
        {breakdown.length ? <ul className={styles.categories}>{breakdown.map(([category, amount]) =>
          <li key={category}>
            <div><span>{category}</span><strong>{money(amount, displayCurrency)}</strong></div>
            <div className={styles.track}><span style={{ width: `${100 * amount / month.total}%` }}/></div>
          </li>)}</ul> : <p className="hint">No spending recorded this month.</p>}
        <dl className={styles.sources}>
          <div><dt>Your group shares</dt><dd>{money(month.shared, displayCurrency)}</dd></div>
          <div><dt>Personal expenses</dt><dd>{money(month.personal, displayCurrency)}</dd></div>
        </dl>
        <p className="hint">Includes your share of group bills and private spending in {displayCurrency} across all categories. Loans, payments and voided bills are excluded.</p>
      </div>
    </div>
  </section>;
}

export function Insights({ groups, personal, inspect }: SpendingProps & { inspect: Inspect }) {
  const [filters, setFilters] = useState(emptyFilters);
  const people = useMemo(() => groups.flatMap(group => [
    ...group.members.map(member => member.name),
    ...group.entries.flatMap(entry => entry.kind === 'expense' ? (entry.guests ?? []).map(person => person.name) : []),
  ]), [groups]);
  const matches = filterActivity(groups, filters);
  const count = matches.reduce((total, group) => total + group.entries.length, 0);
  function exportCsv() {
    const url = URL.createObjectURL(new Blob([activityCsv(matches)], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = 'splitdvide-activity.csv'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return <>
    <Spending groups={groups} personal={personal}/>
    <SearchFilters groups={groups} value={filters} change={setFilters} people={people} count={count}/>
    <div className="actions">
      <button type="button" className="text-action" disabled={!count} onClick={exportCsv}><Download size={17}/>Export CSV</button>
    </div>
    {!count && isFiltering(filters) ? <p className="empty">No matching activity.</p>
      : <Activity groups={matches} inspect={(group, entry) => {
        // Entry details and edits must always see the entire group history.
        const original = groups.find(item => item.id === group.id);
        if (original) inspect(original, entry);
      }}/>}
  </>;
}
