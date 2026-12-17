'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bell, CalendarDays, ChevronDown, Repeat2 } from 'lucide-react';
import type { Expense, Group, PersonalEntry } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { money } from '../../domain/money';
import { advance, calendar, reminders, type Draft, type Preferences } from './dates';
import { update, useSchedule } from './preferences';
import styles from './schedule.module.css';

type Source = { groups: Group[]; personal: PersonalEntry[]; accountId?: string };
type Props = Source & {
  repeat: (group: Group, expense: Expense, onPosted?: () => void) => void;
  inspect: (entry: PersonalEntry) => void;
};

export function ScheduleAlerts({ groups, personal, accountId }: Source) {
  const { key, settings, today } = useSchedule(accountId);
  useEffect(() => {
    if (!settings?.alerts || settings.lastAlert === today || !('Notification' in window) ||
        Notification.permission !== 'granted') return;
    if (!reminders(groups, personal, settings.drafts).some(item => item.date <= today)) return;
    let active = true;
    async function show() {
      const worker = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (!active) return;
      // A second tab can observe this change before the notification resolves.
      let claimed = false;
      const saved = update(key, current => {
        if (!current.alerts || current.lastAlert === today) return current;
        claimed = true;
        return { ...current, lastAlert: today };
      });
      if (!saved || !claimed) return;
      const options = { body: 'Open Personal to review your reminders.', tag: 'splitdvide-due' };
      if (worker?.active && worker.showNotification) await worker.showNotification('Splitdvide', options);
      else new Notification('Splitdvide', options);
    }
    void show().catch(() => {
      // Unsupported browsers can still import the calendar file.
      update(key, current => ({ ...current, alerts: false, lastAlert: undefined }));
    });
    return () => { active = false; };
  }, [groups, key, personal, settings, today]);
  return null;
}

function downloadCalendar(items: { date: string }[]) {
  const url = URL.createObjectURL(new Blob([calendar(items)], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'splitdvide-reminders.ics';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const sourceKey = (draft: Pick<Draft, 'groupId' | 'expenseId'>) => draft.groupId + '/' + draft.expenseId;

export function Schedule({ groups, personal, accountId, repeat, inspect }: Props) {
  const { key, settings, today } = useSchedule(accountId);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const items = useMemo(() => reminders(groups, personal, settings?.drafts ?? []), [groups, personal, settings]);
  const count = items.filter(item => item.date <= today).length;
  const scheduled = new Set(settings?.drafts.map(sourceKey));
  const choices = groups.flatMap(group => group.entries.flatMap(expense =>
    expense.kind === 'expense' && !expense.voided && !scheduled.has(group.id + '/' + expense.id)
      ? [{ group, expense }] : []));

  function save(change: (current: Preferences) => Preferences) {
    const ok = update(key, change);
    setError(ok ? '' : 'Couldn’t save this schedule. Check this browser’s storage settings.');
    return ok;
  }

  function changeDraft(draft: Draft, cancel = false) {
    save(current => ({ ...current, drafts: current.drafts.flatMap(item => {
      if (sourceKey(item) !== sourceKey(draft) || draft.date !== item.date) return [item];
      return cancel ? [] : [advance(item)];
    }) }));
  }

  async function toggleAlerts() {
    if (settings?.alerts) {
      save(current => ({ ...current, alerts: false }));
      return;
    }
    try {
      if (!('Notification' in window) || await Notification.requestPermission() !== 'granted') {
        setError('Notifications are unavailable or blocked here. You can use calendar reminders instead.');
        return;
      }
      save(current => ({ ...current, alerts: true }));
    } catch { setError('This browser couldn’t enable alerts. Try calendar reminders instead.'); }
  }

  return <section className={styles.wrap} aria-label="Reminders and recurring bills">
    <details>
      <summary><CalendarDays size={19}/><strong>Reminders &amp; recurring bills</strong>
        {count > 0 && <small className={styles.status}>{count} due</small>}<ChevronDown size={17}/></summary>
      <div className={styles.body}>
        <p className="hint">Add a due date to money you lend or owe. Recurring group bills stay as drafts until you review and save them.</p>
        {items.map(item => {
          const loan = 'entry' in item;
          const title = loan ? (item.entry.direction === 'lent' ? 'Collect from ' : 'Pay ') + item.entry.person
            : item.expense.description;
          return <article className={styles.item} key={loan ? item.entry.id : sourceKey(item.draft)}>
            <strong>{title} · {money(loan ? item.entry.amount : item.expense.amount)}</strong>
            <small>{loan ? item.entry.reason : item.group.name + ' · ' + item.draft.interval}</small>
            <div className={styles.line}>
              {item.date < today && <small className={styles.status}>Overdue</small>}
              {item.date === today && <small className={styles.due}>Due today</small>}
              <time dateTime={item.date}>{dateLabel(item.date)}</time>
            </div>
            <div className={styles.actions}>
              {loan ? <button className="text-action" onClick={() => inspect(item.entry)}>View record</button> : <>
                <button className="text-action" onClick={() => repeat(item.group, item.expense, () => changeDraft(item.draft))}>
                  Review draft</button>
                <button className="text-action" onClick={() => changeDraft(item.draft)}>Skip once</button>
                <button className="text-action" onClick={() => changeDraft(item.draft, true)}>Cancel schedule</button>
              </>}
            </div>
          </article>;
        })}
        {editing && !!choices.length ? <form className={styles.editor} onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          const selected = choices.find(({ group, expense }) => group.id + '/' + expense.id === values.get('source'));
          if (!selected) return;
          const date = String(values.get('date'));
          const draft: Draft = {
            groupId: selected.group.id, expenseId: selected.expense.id,
            interval: values.get('interval') === 'weekly' ? 'weekly' : 'monthly',
            date, anchor: Number(date.slice(-2)),
          };
          if (save(current => current.drafts.some(item => sourceKey(item) === sourceKey(draft)) ? current :
            { ...current, drafts: [...current.drafts, draft] })) setEditing(false);
        }}>
          <label>Group expense<select name="source" required defaultValue="">
            <option value="" disabled>Choose an existing bill</option>
            {choices.map(({ group, expense }) => <option key={group.id + '/' + expense.id} value={group.id + '/' + expense.id}>
              {group.name} · {expense.description} · {money(expense.amount)} · {dateLabel(expense.date)}
            </option>)}
          </select></label>
          <label>Repeat<select name="interval"><option value="monthly">Monthly</option><option value="weekly">Weekly</option></select></label>
          <label>First due date<input name="date" type="date" min="1900-01-01" max="9998-12-31" defaultValue={today} required/></label>
          <div className={styles.actions}>
            <button className="primary">Save schedule</button>
            <button type="button" className="text-action" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form> : !!choices.length && settings ? <button className="secondary" onClick={() => setEditing(true)}>
          <Repeat2/>Schedule a bill</button> : !items.length && <p className="hint">Save a group expense to schedule it here.</p>}
        {settings && <div className={styles.actions}>
          <button className="text-action" aria-pressed={settings.alerts} onClick={toggleAlerts}>
            <Bell/>{settings.alerts ? 'Turn off alerts' : 'Enable alerts'}</button>
          {!!items.length && <button className="text-action" onClick={() => downloadCalendar(items)}>Export calendar</button>}
        </div>}
        <p className="hint">Schedules stay in this browser. Alerts run once a day while the app is open. Export the listed dates for a private 9 am calendar reminder. Calendar copies won’t update automatically.</p>
        {(!settings || error) && <p className="error" role="alert">{error || 'Saved schedules are unavailable in this browser.'}</p>}
      </div>
    </details>
  </section>;
}
