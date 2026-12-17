import { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import type { AttachmentMeta } from '../../contracts/attachments';
import { categories, type Expense, type Group, type Save } from '../../contracts/ledger';
import { dateLabel, localDate } from '../../domain/dates';
import { money, parseMoney, splitEqual } from '../../domain/money';
import { Avatar, who } from '../../ui/elements';
import { Form } from '../../ui/form';
import { AttachmentPicker } from './attachments';
import { ReceiptScan } from './receipt-scan';

/** Share fields allow zero paise, unlike a bill total, so an over-split can still show its remainder. */
function sharePaise(text: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1] + (match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(value) && value <= 99_999_999_999 ? value : null;
}

const asText = (paise: number) => String(paise / 100);

type GuestDraft = { id: string; name: string; amount: string };

export function ExpenseForm({ groups, initial, save, repeat, editing, upload, canAttach = true }: {
  groups: Group[]; initial: Group; save: Save; repeat?: Expense; editing?: Expense;
  upload?: (groupId: string, file: File) => Promise<AttachmentMeta>; canAttach?: boolean;
}) {
  const source = editing ?? repeat;
  const [groupId, setGroupId] = useState(initial.id);
  const group = groups.find(g => g.id === groupId) ?? initial;
  const [text, setText] = useState(source ? String(source.amount / 100) : '');
  const [description, setDescription] = useState(source?.description ?? '');
  const [category, setCategory] = useState<Expense['category']>(source?.category ?? 'Other');
  const [date, setDate] = useState(editing ? editing.date : localDate);
  const [payerId, setPayer] = useState(source?.payerId ?? group.viewerId);
  const [included, setIncluded] = useState(source?.shares.map(s => s.memberId) ?? group.members.map(m => m.id));
  const [method, setMethod] = useState<Expense['method']>(source?.method ?? 'equal');
  const [custom, setCustom] = useState<Record<string, string>>(() => Object.fromEntries(source?.shares.map(s => [s.memberId, String(s.amount / 100)]) ?? []));
  const [guests, setGuests] = useState<GuestDraft[]>(() => (source?.guests ?? []).map(person => ({
    id: person.id, name: person.name, amount: String(person.amount / 100),
  })));
  const [derived, setDerived] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<AttachmentMeta[]>(() => editing?.attachments ?? []);
  const [uploading, setUploading] = useState(false);
  const amount = parseMoney(text);
  const guestIds = guests.map(person => person.id);
  const equal = amount && included.length + guests.length ? splitEqual(amount, [...included, ...guestIds]) : [];
  const shares = method === 'exact'
    ? included.map(memberId => ({ memberId, amount: parseMoney(custom[memberId] ?? '') ?? 0 }))
    : equal.filter(part => included.includes(part.memberId));
  const guestShares = guests.map(person => ({ id: person.id, name: person.name,
    amount: method === 'exact' ? (parseMoney(person.amount) ?? 0)
      : (equal.find(part => part.memberId === person.id)?.amount ?? 0) }));
  const fronted = guestShares.reduce((sum, person) => sum + person.amount, 0);
  const remaining = (amount ?? 0) - shares.reduce((sum, s) => sum + s.amount, 0) - fronted;
  const duplicate = group.entries.find((e): e is Expense => e.kind === 'expense' && e.id !== editing?.id && !e.voided &&
    e.amount === amount && e.payerId === payerId && e.date === date && e.description.trim().toLowerCase() === description.trim().toLowerCase());

  function chooseMethod(mode: Expense['method']) {
    setMethod(mode);
    if (mode === 'exact' && amount && included.length) {
      // Start from the equal distribution so nobody has to type every share.
      setCustom(Object.fromEntries(splitEqual(amount, [...included, ...guestIds])
        .filter(part => included.includes(part.memberId)).map(part => [part.memberId, asText(part.amount)])));
      setDerived(null);
    }
    if (mode === 'equal') setDerived(null);
  }

  function changeAmount(value: string) {
    setText(value);
    const total = parseMoney(value);
    if (method !== 'exact' || !total || !derived || !included.includes(derived)) return;
    setCustom(current => {
      const filled = included.filter(id => id !== derived).reduce((sum, id) => sum + (sharePaise(current[id] ?? '') ?? 0), 0);
      return { ...current, [derived]: asText(Math.max(0, total - fronted - filled)) };
    });
  }

  function changeShare(memberId: string, value: string) {
    const typed = sharePaise(value);
    const next = { ...custom, [memberId]: value };
    if (!amount) { setCustom(next); setDerived(null); return; }
    const others = included.filter(id => id !== memberId);
    if (typed !== null) {
      // Keep the derived share in step, or derive the single empty share from the rest.
      let target = derived && derived !== memberId && included.includes(derived) ? derived : null;
      if (!target) {
        const empty = others.filter(id => sharePaise(next[id] ?? '') === null);
        if (empty.length === 1) target = empty[0];
      }
      if (target) {
        const filled = included.filter(id => id !== target).reduce((sum, id) => sum + (sharePaise(next[id] ?? '') ?? 0), 0);
        next[target] = asText(Math.max(0, amount - fronted - filled));
        setDerived(target);
      } else setDerived(null);
    } else if (derived === memberId) setDerived(null);
    setCustom(next);
  }

  return <Form label={duplicate ? 'Save anyway' : editing ? 'Save changes' : amount ? `Save ${money(amount)}` : 'Save expense'} submit={() => {
    if (!amount) throw new Error('Enter a positive amount with at most two decimal places.');
    if (!description.trim()) throw new Error('What was the bill for?');
    if (!included.length) throw new Error('Select at least one participant.');
    if (guests.some(person => !person.name.trim())) throw new Error('Name each one-off person.');
    if (method === 'exact') {
      if (included.some(id => (custom[id] ?? '').trim() !== '' && parseMoney(custom[id] ?? '') === null) ||
          guests.some(person => (person.amount ?? '').trim() !== '' && parseMoney(person.amount) === null)) {
        throw new Error('Check the share amounts.');
      }
      if (remaining < 0) throw new Error('Shares can’t exceed the bill.');
    }
    const guestValues = guestShares.map(person => ({ id: person.id, name: person.name, amount: person.amount }));
    const attached = attachments.length ? attachments : null;
    return save(editing
      ? { type: 'reviseExpense', groupId, revision: group.revision, id: editing.id, version: editing.version,
          description, category, amount, date, payerId, method, shares, guests: guestValues, attachments: attached }
      : { type: 'addExpense', groupId, revision: group.revision, description, category, amount, date, payerId, method, shares,
          guests: guestValues, attachments: attached });
  }} disabled={uploading}>
    {editing && <p className="hint">Saving keeps the current version in the expense history.</p>}
    <label>Amount (INR)<div className="amount-field"><span>₹</span>
      <input aria-label="Amount (INR)" required inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={e => changeAmount(e.target.value)}/>
    </div></label>
    <label>Description<input required maxLength={90} placeholder="What was it for?" value={description} onChange={e => setDescription(e.target.value)}/></label>
    <ReceiptScan disabled={uploading} onScanned={result => {
      if (result.amount !== null) changeAmount(String(result.amount / 100));
      if (result.description) setDescription(result.description);
    }}/>
    <div className="field-pair">
      <label>Group<select value={groupId} disabled={!!editing} onChange={event => {
        const next = groups.find(g => g.id === event.target.value)!;
        setGroupId(next.id); setPayer(next.viewerId); setIncluded(next.members.map(m => m.id)); setCustom({}); setDerived(null);
        setAttachments([]);
      }}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      <label>Paid by<select value={payerId} onChange={e => setPayer(e.target.value)}>
        {group.members.map(m => <option key={m.id} value={m.id}>{who(group, m.id)}</option>)}
      </select></label>
    </div>
    <fieldset><legend>Split between</legend>
      <div className="segments">{(['equal', 'exact'] as const).map(mode => <button type="button" key={mode} aria-pressed={method === mode} onClick={() => chooseMethod(mode)}>{mode === 'equal' ? 'Equally' : 'Exact amounts'}</button>)}</div>
      {group.members.map(m => {
        const selected = included.includes(m.id);
        const name = who(group, m.id);
        const equalShare = equal.find(s => s.memberId === m.id);
        return <div className="participant" key={m.id}><label>
          <input type="checkbox" checked={selected} onChange={() => {
            if (selected && derived === m.id) setDerived(null);
            setIncluded(selected ? included.filter(id => id !== m.id) : [...included, m.id]);
          }}/>
          <Avatar name={m.name}/>{name}</label>
          {selected && (method === 'equal' ? <span>{money(equalShare?.amount ?? 0)}</span> :
            <input aria-label={`${name} share`} placeholder={equalShare ? money(equalShare.amount) : '₹0'} inputMode="decimal"
              value={custom[m.id] ?? ''} onChange={e => changeShare(m.id, e.target.value)}/>)}
        </div>;
      })}
      {method === 'exact' && amount !== null && <small role="status"
        className={`remaining ${remaining === 0 ? 'exact' : remaining > 0 ? 'under' : 'over'}`}>
        {money(Math.abs(remaining))} {remaining < 0 ? 'over total' : 'left to split'}
      </small>}
      {method === 'exact' && remaining > 0 && <p className="hint">The unallocated rest counts as the payer’s own share.</p>}
    </fieldset>
    <fieldset><legend>One-off people</legend>
      <p className="hint">For someone outside this group who shares only this bill. {who(group, payerId)} fronts their share until they pay it back.</p>
      {guests.map(person => {
        const share = guestShares.find(candidate => candidate.id === person.id)?.amount ?? 0;
        return <div className="guest" key={person.id}>
          <div className="field-pair">
            <label>Name<input required maxLength={36} placeholder="Name" value={person.name}
              onChange={event => setGuests(guests.map(candidate => candidate.id === person.id
                ? { ...candidate, name: event.target.value } : candidate))}/></label>
            {method === 'exact'
              ? <label>Share<input aria-label={`${person.name || 'One-off'} share`} inputMode="decimal" placeholder="₹0"
                  value={person.amount} onChange={event => setGuests(guests.map(candidate => candidate.id === person.id
                    ? { ...candidate, amount: event.target.value } : candidate))}/></label>
              : <label>Share<input readOnly aria-label={`${person.name || 'One-off'} share`} value={money(share)}/></label>}
          </div>
          <button type="button" className="text-action" onClick={() => setGuests(guests.filter(candidate => candidate.id !== person.id))}>
            Remove one-off person</button>
        </div>;
      })}
      {guests.length < 10 && <button type="button" className="secondary" onClick={() =>
        setGuests([...guests, { id: crypto.randomUUID(), name: '', amount: '' }])}><Plus size={18}/> Add one-off person</button>}
    </fieldset>
    {upload && <AttachmentPicker attachments={attachments} onChange={setAttachments} upload={upload}
      groupId={groupId} canAttach={canAttach} onBusyChange={setUploading}/>}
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
