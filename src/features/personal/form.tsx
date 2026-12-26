import { useState } from 'react';
import { personalCategories, type PersonalEntry, type Save } from '../../contracts/ledger';
import { localDate } from '../../domain/dates';
import { money, parseMoney } from '../../domain/money';
import { Form } from '../../ui/form';
import styles from './personal.module.css';

export function PersonalForm({ entry, initialDirection = 'spent', save }: {
  entry?: PersonalEntry; initialDirection?: PersonalEntry['direction']; save: Save;
}) {
  const [direction, setDirection] = useState(entry?.direction ?? initialDirection);
  const expense = direction === 'spent';
  const [person, setPerson] = useState(entry?.person ?? '');
  const [text, setText] = useState(entry ? String(entry.amount / 100) : '');
  const [reason, setReason] = useState(entry?.reason ?? '');
  const [category, setCategory] = useState<PersonalEntry['category']>(entry?.category ?? 'Other');
  const [tag, setTag] = useState(entry?.tag ?? '');
  const [date, setDate] = useState(entry?.date ?? localDate);
  const [dueDate, setDueDate] = useState(entry?.dueDate ?? '');
  const amount = parseMoney(text);
  return <Form label={entry ? 'Save changes' : 'Add record'} submit={() => {
    if (!amount) throw new Error('Enter a positive amount with at most two decimal places.');
    if (!expense && !person.trim()) throw new Error('Who is this record with?');
    if (!reason.trim()) throw new Error('What was it for?');
    const values = { direction, person: expense ? null : person.trim(), amount, reason: reason.trim(), category,
      tag: tag.trim() || null, date, dueDate: expense ? null : dueDate || null };
    return save(entry
      ? { type: 'revisePersonal', id: entry.id, version: entry.version, ...values }
      : { type: 'addPersonal', ...values });
  }}>
    <fieldset><legend>Record type</legend>
      <div className={`segments ${styles.types}`}>
        <button type="button" disabled={!!entry?.settledAt} aria-pressed={expense} onClick={() => setDirection('spent')}>I spent</button>
        <button type="button" aria-pressed={direction === 'lent'} onClick={() => setDirection('lent')}>I lent</button>
        <button type="button" aria-pressed={direction === 'owed'} onClick={() => setDirection('owed')}>I owe</button>
      </div>
      {entry?.settledAt && <p className="hint">Reopen this record to change it to an expense.</p>}
      {expense && <p className="hint">Only you can see this expense. It won’t change anyone’s balance.</p>}
    </fieldset>
    {!expense && <label>Person<input required maxLength={36} placeholder="Name" value={person} onChange={e => setPerson(e.target.value)}/></label>}
    <label>Amount (INR)<div className="amount-field"><span>₹</span>
      <input aria-label="Amount (INR)" required inputMode="decimal" autoComplete="off" placeholder="0"
        value={text} onChange={e => setText(e.target.value)}/>
    </div></label>
    <label>Reason<input required maxLength={90} placeholder={expense ? 'Lunch, groceries, cab…' : 'Subscription, bill, cash…'}
      value={reason} onChange={e => setReason(e.target.value)}/></label>
    <div className="field-pair">
      <label>Category<select value={category} onChange={e => setCategory(e.target.value as PersonalEntry['category'])}>
        {personalCategories.map(key => <option key={key}>{key}</option>)}</select></label>
      <label>Tag (optional)<input maxLength={24} placeholder={expense ? 'Weekend' : 'Netflix'} value={tag} onChange={e => setTag(e.target.value)}/></label>
    </div>
    <div className={expense ? undefined : 'field-pair'}>
      <label>Date<input type="date" required value={date} onChange={e => setDate(e.target.value)}/></label>
      {!expense && <label>Due date (optional)<input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)}/></label>}
    </div>
  </Form>;
}

export function DeleteRecord({ entry, save }: { entry: PersonalEntry; save: Save }) {
  return <Form label="Delete record" submit={() => save({ type: 'deletePersonal', id: entry.id, version: entry.version })}>
    <p>Delete the {money(entry.amount)} record for {entry.person ?? entry.reason}? This can’t be undone.</p>
    <p className="hint">Personal records are private to your account and never affect shared group balances.</p>
  </Form>;
}
