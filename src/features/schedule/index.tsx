'use client';

import { useEffect, useState } from 'react';
import { Bell, CalendarDays, ChevronDown, Repeat2 } from 'lucide-react';
import type { SharedClient } from '../../client/shared';
import type { SchedulePreferences, ScheduleRule } from '../../contracts/schedule';
import type { Expense, Group, PersonalEntry } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { money } from '../../domain/money';
import { advance, calendar, reminders, type Draft, type Preferences } from './dates';
import { update, useSchedule, useServerSchedule } from './preferences';
import styles from './schedule.module.css';

type Source = { groups: Group[]; personal: PersonalEntry[]; accountId?: string; client?: SharedClient };
type Props = Source & {
  repeat: (group: Group, expense: Expense, onPosted?: () => void) => void;
  inspect: (entry: PersonalEntry) => void;
};

function asDraft(rule: ScheduleRule): Draft {
  return { groupId: rule.groupId, expenseId: rule.expenseId, interval: rule.interval, date: rule.date, anchor: rule.anchor };
}

const defaultPreferences: SchedulePreferences = {
  alerts: false, quietStart: 22, quietEnd: 7, cooldownMinutes: 720, timezone: 'Asia/Kolkata',
};

function preferenceInput(preferences: SchedulePreferences, alerts: boolean) {
  return {
    type: 'preferences' as const,
    alerts, quietStart: preferences.quietStart, quietEnd: preferences.quietEnd,
    cooldownMinutes: preferences.cooldownMinutes, timezone: preferences.timezone,
  };
}

export function ScheduleAlerts({ groups, personal, accountId, client }: Source) {
  const local = useSchedule(accountId);
  const refreshKey = groups.map(group => group.id + ':' + group.revision).join('|') + '|' +
    personal.map(entry => entry.id + ':' + entry.version).join(',');
  const { state: remoteState, mutate: remoteMutate } = useServerSchedule(client, refreshKey, false);
  useEffect(() => {
    const alerts = client ? remoteState?.preferences.alerts ?? false : local.settings?.alerts ?? false;
    if (!alerts || local.settings?.lastAlert === local.today || !('Notification' in window) ||
        Notification.permission !== 'granted') return;
    const drafts = client ? (remoteState?.rules ?? []).map(asDraft) : local.settings?.drafts ?? [];
    if (!reminders(groups, personal, drafts).some(item => item.date <= local.today)) return;
    let active = true;
    async function show() {
      const worker = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      if (!active) return;
      // A second tab can observe this change before the notification resolves.
      let claimed = false;
      const saved = update(local.key, current => {
        if (!current.alerts || current.lastAlert === local.today) return current;
        claimed = true;
        return { ...current, lastAlert: local.today };
      });
      if (!saved && !client) return;
      if (!claimed) return;
      const options = { body: 'Open Personal to review your reminders.', tag: 'splitdvide-due' };
      if (worker?.active && worker.showNotification) await worker.showNotification('Splitdvide', options);
      else new Notification('Splitdvide', options);
    }
    void show().catch(async () => {
      // Unsupported browsers can still import the calendar file.
      update(local.key, current => ({ ...current, alerts: false, lastAlert: undefined }));
      if (client && remoteState) await remoteMutate(preferenceInput(remoteState.preferences, false));
    });
    return () => { active = false; };
  }, [client, groups, local.key, local.settings, local.today, personal, refreshKey, remoteMutate, remoteState]);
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

export function Schedule({ groups, personal, accountId, repeat, inspect, client }: Props) {
  const local = useSchedule(accountId);
  const refreshKey = groups.map(group => group.id + ':' + group.revision).join('|') + '|' +
    personal.map(entry => entry.id + ':' + entry.version).join(',');
  const remote = useServerSchedule(client, refreshKey);
  const { key, today } = local;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState('');
  const drafts = client ? (remote.state?.rules ?? []).map(asDraft) : local.settings?.drafts ?? [];
  const items = reminders(groups, personal, drafts);
  const count = items.filter(item => item.date <= today).length;
  const scheduled = new Set(drafts.map(sourceKey));
  const choices = groups.flatMap(group => group.entries.flatMap(expense =>
    expense.kind === 'expense' && !expense.voided && !scheduled.has(group.id + '/' + expense.id)
      ? [{ group, expense }] : []));
  const available = client ? remote.state !== null : local.settings !== null;
  const alerts = client ? remote.state?.preferences.alerts ?? false : local.settings?.alerts ?? false;

  function save(change: (current: Preferences) => Preferences) {
    const ok = update(key, change);
    setError(ok ? '' : 'Couldn’t save this schedule. Check this browser’s storage settings.');
    return ok;
  }

  async function serverMutate(request: Parameters<typeof remote.mutate>[0]) {
    const ok = await remote.mutate(request);
    setError(ok ? '' : 'Couldn’t sync this schedule. Check your connection and try again.');
    return ok;
  }

  function ruleFor(draft: Draft) {
    return remote.state?.rules.find(rule => rule.groupId === draft.groupId &&
      rule.expenseId === draft.expenseId && rule.date === draft.date);
  }

  async function changeDraft(draft: Draft, cancel = false) {
    setError('');
    if (client) {
      const rule = ruleFor(draft);
      if (!rule) {
        setError('This schedule changed on another device. Refresh and try again.');
        remote.reload();
        return;
      }
      await serverMutate(cancel ? { type: 'cancelRule', id: rule.id }
        : { type: 'advanceRule', id: rule.id, date: draft.date });
      return;
    }
    save(current => ({ ...current, drafts: current.drafts.flatMap(item => {
      if (sourceKey(item) !== sourceKey(draft) || draft.date !== item.date) return [item];
      return cancel ? [] : [advance(item)];
    }) }));
  }

  async function toggleAlerts() {
    setError('');
    if (client) {
      const current = remote.state?.preferences ?? defaultPreferences;
      if (current.alerts) {
        await serverMutate(preferenceInput(current, false));
        return;
      }
      try {
        if (!('Notification' in window) || await Notification.requestPermission() !== 'granted') {
          setError('Notifications are unavailable or blocked here. You can use calendar reminders instead.');
          return;
        }
        await serverMutate({ ...preferenceInput(current, true),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata' });
      } catch { setError('This browser couldn’t enable alerts. Try calendar reminders instead.'); }
      return;
    }
    if (local.settings?.alerts) {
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
          const currency = loan ? 'INR' : item.group.currency;
          return <article className={styles.item} key={loan ? item.entry.id : sourceKey(item.draft)}>
            <strong>{title} · {money(loan ? item.entry.amount : item.expense.amount, currency)}</strong>
            <small>{loan ? item.entry.reason : item.group.name + ' · ' + item.draft.interval}</small>
            <div className={styles.line}>
              {item.date < today && <small className={styles.status}>Overdue</small>}
              {item.date === today && <small className={styles.due}>Due today</small>}
              <time dateTime={item.date}>{dateLabel(item.date)}</time>
            </div>
            <div className={styles.actions}>
              {loan ? <button className="text-action" onClick={() => inspect(item.entry)}>View record</button> : <>
                <button className="text-action" onClick={() => repeat(item.group, item.expense, () => void changeDraft(item.draft))}>
                  Review draft</button>
                <button className="text-action" onClick={() => void changeDraft(item.draft)}>Skip once</button>
                <button className="text-action" onClick={() => void changeDraft(item.draft, true)}>Cancel schedule</button>
              </>}
            </div>
          </article>;
        })}
        {editing && !!choices.length ? <form className={styles.editor} onSubmit={async event => {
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
          if (client) {
            const ok = await serverMutate({ type: 'createRule', groupId: draft.groupId, expenseId: draft.expenseId,
              interval: draft.interval, date: draft.date, anchor: draft.anchor });
            if (ok) setEditing(false);
            return;
          }
          if (save(current => current.drafts.some(item => sourceKey(item) === sourceKey(draft)) ? current :
            { ...current, drafts: [...current.drafts, draft] })) setEditing(false);
        }}>
          <label>Group expense<select name="source" required defaultValue="">
            <option value="" disabled>Choose an existing bill</option>
            {choices.map(({ group, expense }) => <option key={group.id + '/' + expense.id} value={group.id + '/' + expense.id}>
              {group.name} · {expense.description} · {money(expense.amount, group.currency)} · {dateLabel(expense.date)}
            </option>)}
          </select></label>
          <label>Repeat<select name="interval"><option value="monthly">Monthly</option><option value="weekly">Weekly</option></select></label>
          <label>First due date<input name="date" type="date" min="1900-01-01" max="9998-12-31" defaultValue={today} required/></label>
          <div className={styles.actions}>
            <button className="primary">Save schedule</button>
            <button type="button" className="text-action" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form> : !!choices.length && available ? <button className="secondary" onClick={() => setEditing(true)}>
          <Repeat2/>Schedule a bill</button> : !items.length && <p className="hint">Save a group expense to schedule it here.</p>}
        {available && <div className={styles.actions}>
          <button className="text-action" aria-pressed={alerts} onClick={() => void toggleAlerts()}>
            <Bell/>{alerts ? 'Turn off alerts' : 'Enable alerts'}</button>
          {!!items.length && <button className="text-action" onClick={() => downloadCalendar(items)}>Export calendar</button>}
        </div>}
        <p className="hint">{client
          ? 'Schedules and alert preferences sync across your devices. Alerts run once a day while the app is open, and the server job checks due reminders outside quiet hours.'
          : 'Schedules stay in this browser. Alerts run once a day while the app is open. Export the listed dates for a private 9 am calendar reminder. Calendar copies won’t update automatically.'}</p>
        {client && alerts && <p className="hint">Quiet hours: {String(remote.state?.preferences.quietStart ?? 22).padStart(2, '0')}:00–{String(remote.state?.preferences.quietEnd ?? 7).padStart(2, '0')}:00 ({remote.state?.preferences.timezone ?? 'Asia/Kolkata'}); reminder cooldown {remote.state?.preferences.cooldownMinutes ?? 720} minutes.</p>}
        {(!available || error || (client && remote.error)) && <p className="error" role="alert">
          {error || (client && remote.error ? 'Couldn’t load synced schedules.' : 'Saved schedules are unavailable in this browser.')}</p>}
      </div>
    </details>
  </section>;
}
