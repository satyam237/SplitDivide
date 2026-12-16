import { useId, useState } from 'react';
import { categories, type Expense, type Group, type Save } from '../../contracts/ledger';
import { dateLabel, localDate } from '../../domain/dates';
import { money, parseMoney, splitEqual } from '../../domain/money';
import { Avatar, who } from '../../ui/elements';
import { Form } from '../../ui/form';

export function ExpenseForm({ groups, initial, save, repeat }: {
  groups: Group[]; initial: Group; save: Save; repeat?: Expense;
}) {
  const [groupId, setGroupId] = useState(initial.id);
  const group = groups.find(g => g.id === groupId) ?? initial;
  const [text, setText] = useState(repeat ? String(repeat.amount / 100) : '');
  const [description, setDescription] = useState(repeat?.description ?? '');
  const [category, setCategory] = useState<Expense['category']>(repeat?.category ?? 'Other');
  const [date, setDate] = useState(localDate);
  const [payerId, setPayer] = useState(repeat?.payerId ?? group.viewerId);
  const [included, setIncluded] = useState(repeat?.shares.map(s => s.memberId) ?? group.members.map(m => m.id));
  const [method, setMethod] = useState<Expense['method']>(repeat?.method ?? 'equal');
  const [custom, setCustom] = useState<Record<string, string>>(() => Object.fromEntries(repeat?.shares.map(s => [s.memberId, String(s.amount / 100)]) ?? []));
  const amount = parseMoney(text);
  const shares = method === 'exact'
    ? included.map(memberId => ({ memberId, amount: parseMoney(custom[memberId] ?? '') ?? 0 }))
    : amount && included.length ? splitEqual(amount, included) : [];
  const remaining = (amount ?? 0) - shares.reduce((sum, s) => sum + s.amount, 0);
  const duplicate = group.entries.find((e): e is Expense => e.kind === 'expense' && e.amount === amount && e.payerId === payerId &&
    e.date === date && e.description.trim().toLowerCase() === description.trim().toLowerCase());

  return <Form label={duplicate ? 'Save anyway' : amount ? `Save ${money(amount)}` : 'Save expense'} submit={() => {
    if (!amount) throw new Error('Enter a positive amount with at most two decimal places.');
    if (!description.trim()) throw new Error('What was the bill for?');
    if (!included.length) throw new Error('Select at least one participant.');
    if (method === 'exact' && shares.some(s => !s.amount)) throw new Error('Enter each share or uncheck that person.');
    if (remaining !== 0) throw new Error('Shares must add up to the bill.');
    return save({ type: 'addExpense', groupId, revision: group.revision, description, category, amount, date, payerId, method, shares });
  }}>
    <label>Amount (INR)<div className="amount-field"><span>₹</span>
      <input aria-label="Amount (INR)" required inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={e => setText(e.target.value)}/>
    </div></label>
    <label>Description<input required maxLength={90} placeholder="What was it for?" value={description} onChange={e => setDescription(e.target.value)}/></label>
    <div className="field-pair">
      <label>Group<select value={groupId} onChange={event => {
        const next = groups.find(g => g.id === event.target.value)!;
        setGroupId(next.id); setPayer(next.viewerId); setIncluded(next.members.map(m => m.id)); setCustom({});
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
          {selected && (method === 'equal' ? <span>{money(shares.find(s => s.memberId === m.id)?.amount ?? 0)}</span> :
            <input aria-label={`${name} share`} placeholder="₹0" required inputMode="decimal" value={custom[m.id] ?? ''} onChange={e => setCustom({ ...custom, [m.id]: e.target.value })}/>)}
        </div>;
      })}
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
