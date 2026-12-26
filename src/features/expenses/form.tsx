import { useId, useState } from 'react';
import { UserPlus, X } from 'lucide-react';
import { categories, type Expense, type Group, type Save } from '../../contracts/ledger';
import { dateLabel, localDate } from '../../domain/dates';
import { expenseGuests, money, parseMoney, splitEqual } from '../../domain/money';
import { Avatar, who } from '../../ui/elements';
import { Form } from '../../ui/form';

const guestSlot = (index: number) => `guest-${String(index + 1).padStart(2, '0')}`;

export function ExpenseForm({ groups, initial, save, repeat, edit }: {
  groups: Group[]; initial: Group; save: Save; repeat?: Expense; edit?: Expense;
}) {
  const source = edit ?? repeat;
  const [groupId, setGroupId] = useState(initial.id);
  // An edit is tied to the revision that populated the draft, even if another tab saves.
  const current = groups.find(g => g.id === groupId);
  const group = edit ? initial : current ?? initial;
  const stale = edit && current?.revision !== group.revision;
  const [text, setText] = useState(source ? String(source.amount / 100) : '');
  const [description, setDescription] = useState(source?.description ?? '');
  const [category, setCategory] = useState<Expense['category']>(source?.category ?? 'Other');
  const [date, setDate] = useState(() => edit?.date ?? localDate());
  const [payerId, setPayer] = useState(source?.payerId ?? group.viewerId);
  // Strip only the expense suffix; keep each guest's slot stable on edits.
  const [original] = useState(() => source?.shares.map(s => s.guestName === undefined ? s :
    { ...s, memberId: s.memberId.slice(0, -source.id.length - 1) }));
  const [included, setIncluded] = useState(original?.map(s => s.memberId) ?? group.members.map(m => m.id));
  const [guests, setGuests] = useState<Record<string, string>>(() => Object.fromEntries(
    original?.flatMap(s => s.guestName === undefined ? [] : [[s.memberId, s.guestName]]) ?? []));
  const guestIds = Object.keys(guests).sort();
  const savedGuests = guestIds.length ? expenseGuests(group) : [];
  const [method, setMethod] = useState<Expense['method']>(source?.method ?? 'equal');
  const [custom, setCustom] = useState<Record<string, string>>(() => Object.fromEntries(original?.map(s => [s.memberId, String(s.amount / 100)]) ?? []));
  const amount = parseMoney(text);
  const split = method === 'exact'
    ? included.map(memberId => ({ memberId, amount: parseMoney(custom[memberId] ?? '') ?? 0 }))
    : amount && included.length ? splitEqual(amount, included) : [];
  const shares = split.map(s => guests[s.memberId] === undefined ? s : { ...s, guestName: guests[s.memberId] });
  const remaining = (amount ?? 0) - shares.reduce((sum, s) => sum + s.amount, 0);
  const duplicate = group.entries.find((e): e is Expense => e.kind === 'expense' && e.id !== edit?.id && e.amount === amount && e.payerId === payerId &&
    e.date === date && e.description.trim().toLowerCase() === description.trim().toLowerCase());

  function addGuest() {
    let index = 0;
    while (guestSlot(index) in guests) index++;
    const id = guestSlot(index);
    setGuests({ ...guests, [id]: '' });
    setIncluded([...included, id]);
    setCustom({ ...custom, [id]: '' });
  }

  function shareField(id: string, name: string) {
    return method === 'equal' ? <span>{money(shares.find(s => s.memberId === id)?.amount ?? 0)}</span> :
      <input aria-label={`${name} share`} placeholder="₹0" required inputMode="decimal" value={custom[id] ?? ''} onChange={e => setCustom({ ...custom, [id]: e.target.value })}/>;
  }

  return <Form disabled={stale} label={duplicate ? 'Save anyway' : edit ? 'Save changes' : amount ? `Save ${money(amount)}` : 'Save expense'} submit={() => {
    if (!amount) throw new Error('Enter a positive amount with at most two decimal places.');
    if (!description.trim()) throw new Error('What was the bill for?');
    if (!included.length) throw new Error('Select at least one participant.');
    if (included.length > 50) throw new Error('Split each bill between at most 50 people.');
    if (method === 'exact' && shares.some(s => !s.amount)) throw new Error('Enter each share or uncheck that person.');
    if (remaining !== 0) throw new Error('Shares must add up to the bill.');
    const fields = { groupId, revision: group.revision, description, category, amount, date, payerId, method, shares };
    return save(edit
      ? { ...fields, type: 'editExpense', expenseId: edit.id, version: edit.version }
      : { ...fields, type: 'addExpense' });
  }}>
    {stale && <p role="alert" className="warning">This group changed. Reopen the expense to review the latest split before editing.</p>}
    {edit && group.entries.some(e => e.kind === 'payment') &&
      <p className="hint">Recorded payments stay the same. Changing this split can reopen a settled balance.</p>}
    <label>Amount (INR)<div className="amount-field"><span>₹</span>
      <input aria-label="Amount (INR)" required inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={e => setText(e.target.value)}/>
    </div></label>
    <label>Description<input required maxLength={90} placeholder="What was it for?" value={description} onChange={e => setDescription(e.target.value)}/></label>
    <div className="field-pair">
      <label>Group<select disabled={!!edit} value={groupId} onChange={event => {
        const next = groups.find(g => g.id === event.target.value)!;
        setGroupId(next.id); setPayer(next.viewerId); setIncluded(next.members.map(m => m.id)); setCustom({}); setGuests({});
      }}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <label>Paid by<select value={payerId} onChange={e => setPayer(e.target.value)}>
        {group.members.map(m => <option key={m.id} value={m.id}>{who(group, m.id)}</option>)}
      </select></label>
    </div>
    <fieldset><legend>Split between</legend>
      <div className="segments">{(['equal', 'exact'] as const).map(mode => <button type="button" key={mode} aria-pressed={method === mode} onClick={() => setMethod(mode)}>{mode === 'equal' ? 'Equally' : 'Exact amounts'}</button>)}</div>
      {group.members.map(m => {
        const selected = included.includes(m.id);
        const name = who(group, m.id);
        return <div className="participant" key={m.id}><label>
          <input type="checkbox" checked={selected} onChange={() => setIncluded(selected ? included.filter(id => id !== m.id) : [...included, m.id])}/>
          <Avatar name={m.name}/>{name}</label>
          {selected && shareField(m.id, name)}
        </div>;
      })}
      {guestIds.map((id, i) => {
        const existing = savedGuests.findIndex(g => g.id === `${id}-${edit?.id}`);
        const label = `Guest ${existing >= 0 ? existing + 1 : savedGuests.length + i + 1}`;
        return <div className="line" key={id}>
          <div className="min-w-0 grow pb-2">
            <div className="participant"><strong>{label}</strong>{shareField(id, label)}</div>
            <input aria-label={`${label} name (optional)`} placeholder="Name (optional)" maxLength={36}
              value={guests[id]} onChange={e => setGuests({ ...guests, [id]: e.target.value })}/>
          </div>
          <button type="button" className="icon-button" aria-label={`Remove ${label}`} onClick={() => {
            const next = { ...guests };
            delete next[id];
            setGuests(next);
            setIncluded(included.filter(person => person !== id));
          }}><X size={18}/></button>
        </div>;
      })}
      {included.length < 50 && <button className="text-action" type="button" onClick={addGuest}><UserPlus size={18}/>Add guest</button>}
      {guestIds.length > 0 && <p className="hint mb-2">Guests are only on this bill. Leave the name blank to keep a guest anonymous.</p>}
      {method === 'exact' && <small role="status">{money(Math.abs(remaining))} {remaining < 0 ? 'over total' : 'left to split'}</small>}
    </fieldset>
    <div className="field-pair">
      <label>Category<select value={category} onChange={e => setCategory(e.target.value as Expense['category'])}>
        {categories.map(key => <option key={key}>{key}</option>)}</select></label>
      <label>Date<input type="date" required value={date} onChange={e => setDate(e.target.value)}/></label>
    </div>
    {duplicate && <DuplicateWarning key={duplicate.id} group={group} expense={duplicate}/>}
  </Form>;
}

function DuplicateWarning({ group, expense }: { group: Group; expense: Expense }) {
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);

  return <div className="warning">
    <p role="alert">A bill with the same name, payer, amount and date already exists in {group.name}.</p>
    <button type="button" className="text-action min-w-11" aria-expanded={expanded} aria-controls={detailsId}
      onClick={() => setExpanded(open => !open)}>{expanded ? 'Hide details' : 'View'}</button>
    <section id={detailsId} hidden={!expanded} aria-label="Matching saved expense">
      <h3 className="font-semibold wrap-anywhere">{expense.description}</h3>
      <p className="subtle"><time dateTime={expense.date}>{dateLabel(expense.date)}</time> · <span>{who(group, expense.payerId)} paid {money(expense.amount)}</span></p>
      <ul aria-label="Original participant shares" className="mt-2">{expense.shares.map(share =>
        <li className="line" key={share.memberId}>{who(group, share.memberId)} <strong>{money(share.amount)}</strong></li>
      )}</ul>
    </section>
  </div>;
}
