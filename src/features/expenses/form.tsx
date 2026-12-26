import { useId, useState } from 'react';
import { Plus } from 'lucide-react';
import type { AttachmentMeta } from '../../contracts/attachments';
import { categories, type Expense, type Group, type ReceiptItem, type RoundingMode, type Save, type Share } from '../../contracts/ledger';
import { dateLabel, localDate } from '../../domain/dates';
import { money, currencySymbol, parseMoney, roundingOverflow, roundSplit, splitEqual, splitWeighted } from '../../domain/money';
import { parseNaturalExpense } from '../../domain/natural';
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

function percentBps(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const value = Number(match[1] + (match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(value) && value <= 10_000 ? value : null;
}

function formatBps(value: number) {
  return String(value / 100);
}

function formatPercent(value: number) {
  return (value / 100).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function weight(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000 ? value : null;
}

const asText = (paise: number) => String(paise / 100);
const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const selfWords = new Set(['me', 'i', 'myself', 'my', 'mine', 'you', 'yourself', 'your', 'yours']);
const thirdPersonWords = new Set(['him', 'his', 'he', 'himself', 'her', 'hers', 'she', 'herself',
  'them', 'they', 'their', 'themselves']);
const prettyName = (value: string) => value ? value[0].toLocaleUpperCase() + value.slice(1) : value;

type GuestDraft = { id: string; name: string; amount: string };

export function ExpenseForm({ groups, initial, save, repeat, editing, upload, canAttach = true }: {
  groups: Group[]; initial: Group; save: Save; repeat?: Expense; editing?: Expense;
  upload?: (groupId: string, file: File) => Promise<AttachmentMeta>; canAttach?: boolean;
}) {
  const source = editing ?? repeat;
  const [groupId, setGroupId] = useState(initial.id);
  const group = groups.find(g => g.id === groupId) ?? initial;
  const active = group.members.filter(member => !member.removedAt);
  const initialMethod = source?.method ?? 'equal';
  const inputs = source?.originalSplit?.shares ?? source?.shares;
  const initialIncluded = inputs ? inputs.map(s => s.memberId).filter(id => active.some(m => m.id === id)) : active.map(m => m.id);
  function initialCustom(): Record<string, string> {
    if (!inputs) return {};
    if (initialMethod === 'exact') return Object.fromEntries(inputs.map(s => [s.memberId, asText(s.amount)]));
    if (initialMethod === 'share') return Object.fromEntries(inputs.map(s => [s.memberId, String(s.weight ?? Math.max(1, s.amount))]));
    if (initialMethod === 'percent') {
      if (inputs.every(s => s.weight !== undefined)) return Object.fromEntries(inputs.map(s => [s.memberId, formatBps(s.weight!)]));
      const total = inputs.reduce((sum, share) => sum + share.amount, 0);
      if (!total) return {};
      let left = 10_000;
      const sorted = [...inputs].sort((a, b) => a.memberId.localeCompare(b.memberId));
      const values: Record<string, string> = {};
      sorted.forEach((share, index) => {
        const bps = index === sorted.length - 1 ? left : Math.min(left, Math.floor(share.amount * 10_000 / total));
        values[share.memberId] = formatBps(bps);
        left -= bps;
      });
      return values;
    }
    return {};
  }
  const [text, setText] = useState(source ? String(source.amount / 100) : '');
  const [description, setDescription] = useState(source?.description ?? '');
  const [category, setCategory] = useState<Expense['category']>(source?.category ?? 'Other');
  const [date, setDate] = useState(editing ? editing.date : localDate);
  const [payerId, setPayer] = useState(source?.payerId ?? group.viewerId);
  const [included, setIncluded] = useState<string[]>(initialIncluded);
  const [method, setMethod] = useState<Expense['method']>(initialMethod);
  const groupRounding = group.expenseRounding?.mode ?? 'none';
  const [rounding, setRounding] = useState<RoundingMode>(editing ? editing.rounding ?? 'none' : groupRounding);
  const [custom, setCustom] = useState<Record<string, string>>(initialCustom);
  const [derived, setDerived] = useState<string | null>(null);
  const [guests, setGuests] = useState<GuestDraft[]>(() => (source?.guests ?? []).map(person => ({
    id: person.id, name: person.name,
    amount: asText(source?.originalSplit?.guests.find(guest => guest.id === person.id)?.amount ?? person.amount),
  })));
  const [attachments, setAttachments] = useState<AttachmentMeta[]>(() => editing?.attachments ?? []);
  const [receiptItems, setReceiptItems] = useState<ReceiptItem[]>(() => source?.items ?? []);
  const [payerMode, setPayerMode] = useState(Boolean(source?.payers && source.payers.length > 1));
  const [payerAmounts, setPayerAmounts] = useState<Record<string, string>>(() => {
    if (!source?.payers || source.payers.length <= 1) return {};
    return Object.fromEntries(active.map(member => {
      const part = source.payers?.find(item => item.memberId === member.id);
      return [member.id, part ? asText(part.amount) : ''];
    }));
  });
  const [uploading, setUploading] = useState(false);
  const [naturalText, setNaturalText] = useState('');
  const [naturalNote, setNaturalNote] = useState('');

  const amount = parseMoney(text);
  const guestIds = guests.map(person => person.id);
  const equal = amount && included.length + guests.length ? splitEqual(amount, [...included, ...guestIds]) : [];
  const guestShares = guests.map(person => ({ id: person.id, name: person.name,
    amount: method === 'equal' ? (equal.find(part => part.memberId === person.id)?.amount ?? 0) : (parseMoney(person.amount) ?? 0) }));
  const fronted = guestShares.reduce((sum, person) => sum + person.amount, 0);
  const exactShares = included.map(memberId => ({ memberId, amount: sharePaise(custom[memberId] ?? '') ?? 0 }));
  const percentParts = included.map(memberId => ({ memberId, weight: percentBps(custom[memberId] ?? '') ?? 0 }));
  const percentTotal = percentParts.reduce((sum, part) => sum + part.weight, 0);
  const shareParts = included.map(memberId => ({ memberId, weight: weight(custom[memberId] ?? '') ?? 0 }));
  const shareTotal = shareParts.reduce((sum, part) => sum + part.weight, 0);
  const baseTotal = (amount ?? 0) - fronted;
  const weighted = method === 'percent' && amount && percentTotal === 10_000 && baseTotal > 0
    ? splitWeighted(baseTotal, percentParts)
    : method === 'share' && amount && shareTotal > 0 && baseTotal > 0
      ? splitWeighted(baseTotal, shareParts)
      : [];
  const shares = method === 'equal'
    ? equal.filter(part => included.includes(part.memberId))
    : method === 'exact' ? exactShares : (method === 'percent' ? percentParts : shareParts).map(part => ({
      ...part, amount: weighted.find(share => share.memberId === part.memberId)?.amount ?? 0,
    }));
  const remaining = (amount ?? 0) - shares.reduce((sum, s) => sum + s.amount, 0) - fronted;
  const payerParts = active.map(member => ({
    memberId: member.id, amount: parseMoney(payerAmounts[member.id] ?? '') ?? 0,
  }));
  const payerTotal = payerParts.reduce((sum, part) => sum + part.amount, 0);
  const effectivePayerId = payerMode
    ? payerParts.find(part => part.amount > 0)?.memberId ?? group.viewerId
    : payerId;
  const rounded = rounding !== 'none' && amount && included.length && remaining >= 0 &&
    (method === 'equal' || method === 'exact' || weighted.length)
    ? roundSplit({ amount, payerId: effectivePayerId, method, shares, guests: guestShares, rounding })
    : undefined;
  const payerBefore = (shares.find(part => part.memberId === effectivePayerId)?.amount ?? 0) + remaining;
  const payerAfter = rounded?.shares.find(part => part.memberId === effectivePayerId)?.amount ?? 0;
  const duplicate = group.entries.find((e): e is Expense => e.kind === 'expense' && e.id !== editing?.id && !e.voided &&
    e.amount === amount && e.payerId === effectivePayerId && e.date === date &&
    e.description.trim().toLowerCase() === description.trim().toLowerCase());

  function chooseMethod(mode: Expense['method']) {
    setMethod(mode);
    setDerived(null);
    if (mode === 'equal') return;
    if (mode === 'exact') {
      if (amount && included.length) {
        // Start from the equal distribution so nobody has to type every share.
        setCustom(Object.fromEntries(splitEqual(amount, [...included, ...guestIds])
          .filter(part => included.includes(part.memberId)).map(part => [part.memberId, asText(part.amount)])));
      }
      return;
    }
    if (mode === 'percent') {
      if (!included.length) return;
      const sorted = [...included].sort();
      const base = Math.floor(10_000 / sorted.length);
      const remainder = 10_000 - base * sorted.length;
      setCustom(Object.fromEntries(sorted.map((id, index) => [id, formatBps(base + Number(index < remainder))])));
      return;
    }
    setCustom(Object.fromEntries(included.map(id => [id, '1'])));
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

  function applyNatural() {
    const draft = parseNaturalExpense(naturalText);
    if (draft.amount !== null) changeAmount(asText(draft.amount));
    if (draft.description) setDescription(draft.description);
    const names = new Map(active.map(member => [normalize(member.name), member.id]));
    let payerMemberId: string | null = null;
    let payerWarning = '';
    if (draft.payerName) {
      const key = normalize(draft.payerName);
      const match = selfWords.has(key) ? group.viewerId : names.get(key);
      if (match && active.some(member => member.id === match)) {
        payerMemberId = match;
        setPayerMode(false);
        setPayer(match);
      } else {
        payerWarning = `Couldn’t match payer “${draft.payerName}”. Choose who paid manually.`;
      }
    }
    // Third-person pronouns refer back to the last named person (the payer in
    // “Rahul paid …, split among me, him, Ayan and Harsh”), never to the viewer.
    let lastNamedId: string | null = payerMemberId && payerMemberId !== group.viewerId ? payerMemberId : payerMemberId;
    const thirdTarget = () => lastNamedId && lastNamedId !== group.viewerId
      ? lastNamedId : payerMemberId && payerMemberId !== group.viewerId ? payerMemberId : null;

    type ResolvedParticipant = { memberId?: string; guestName?: string; percent: number | null; index: number };
    const resolved: ResolvedParticipant[] = [];
    const addMember = (memberId: string, percent: number | null = null) => {
      if (!resolved.some(entry => entry.memberId === memberId)) resolved.push({ memberId, percent, index: resolved.length });
    };
    if (draft.includesEveryone) {
      for (const member of active) addMember(member.id);
    } else if (draft.participants) {
      draft.participants.forEach((raw, index) => {
        const key = normalize(raw);
        const percent = draft.percentages?.[index] ?? null;
        if (selfWords.has(key)) { addMember(group.viewerId, percent); return; }
        if (thirdPersonWords.has(key)) {
          const target = thirdTarget();
          if (target) { addMember(target, percent); return; }
          resolved.push({ guestName: prettyName(raw), percent, index });
          return;
        }
        const match = names.get(key);
        if (match) {
          addMember(match, percent);
          if (match !== group.viewerId) lastNamedId = match;
        } else {
          resolved.push({ guestName: prettyName(raw), percent, index });
        }
      });
      if (payerMemberId && active.some(member => member.id === payerMemberId)) addMember(payerMemberId);
    }
    const nextIncluded = resolved.flatMap(entry => entry.memberId ? [entry.memberId] : []);
    const nextGuests = resolved.flatMap(entry => entry.guestName
      ? [{ id: crypto.randomUUID(), name: entry.guestName, amount: '' }] : []);
    const hasPercentages = resolved.some(entry => entry.percent !== null);
    const notes: string[] = [];
    if (payerWarning) notes.push(payerWarning);
    if (nextGuests.length) notes.push(`Added as one-off: ${nextGuests.map(person => person.name).join(', ')}.`);

    if (hasPercentages && draft.amount !== null && resolved.length) {
      const known = resolved.reduce((sum, entry) => sum + Math.max(0, entry.percent ?? 0), 0);
      const missing = resolved.filter(entry => entry.percent === null).length;
      const remaining = Math.max(0, 100 - known);
      const weights = resolved.map((entry, index) => {
        const value = entry.percent ?? (missing ? remaining / missing : 0);
        return { memberId: `p${index}`, weight: Math.max(0, Math.round(value * 100)) };
      });
      const totalWeight = weights.reduce((sum, part) => sum + part.weight, 0);
      if (totalWeight > 0) {
        const amounts = splitWeighted(draft.amount, weights);
        const amountsById = new Map(amounts.map(part => [part.memberId, part.amount]));
        const memberShares: Record<string, string> = {};
        const guestShares = new Map<string, string>();
        resolved.forEach((entry, index) => {
          const value = amountsById.get(`p${index}`) ?? 0;
          if (entry.memberId) memberShares[entry.memberId] = asText(value);
          if (entry.guestName) guestShares.set(entry.guestName, asText(value));
        });
        setMethod('exact');
        setDerived(null);
        setIncluded(nextIncluded);
        setCustom(memberShares);
        setGuests(nextGuests.map(person => ({ ...person, amount: guestShares.get(person.name) ?? '0' })));
        if (Math.abs(known - 100) > 0.001 && !missing) notes.push('Percentages didn’t total 100%, so amounts were scaled to the bill.');
        else if (missing) notes.push('People without a percentage shared the remaining percentage.');
        notes.push('Applied percentages as exact amounts. Review before saving.');
      } else {
        setMethod('equal'); setIncluded(nextIncluded); setGuests(nextGuests); setCustom({}); setDerived(null);
      }
    } else if (resolved.length || draft.includesEveryone) {
      setMethod('equal');
      setDerived(null);
      setCustom({});
      setIncluded(nextIncluded);
      setGuests(nextGuests);
      if (hasPercentages && draft.amount === null) notes.push('Add an amount to calculate the percentages.');
    }
    if (draft.amount === null) notes.unshift('Add an amount — it wasn’t clear from that sentence.');
    if (!notes.length) notes.push('Draft ready. Review the amount, people and split before saving.');
    setNaturalNote(notes.join(' '));
  }

  return <Form label={duplicate ? 'Save anyway' : editing ? 'Save changes' : amount ? `Save ${money(amount, group.currency)}` : 'Save expense'} submit={() => {
    if (!amount) throw new Error('Enter a positive amount with at most two decimal places.');
    if (!description.trim()) throw new Error('What was the bill for?');
    if (!included.length) throw new Error('Select at least one participant.');
    if (guests.some(person => !person.name.trim())) throw new Error('Name each one-off person.');
    if (method === 'exact') {
      if (included.some(id => (custom[id] ?? '').trim() !== '' && sharePaise(custom[id] ?? '') === null) ||
          guests.some(person => (person.amount ?? '').trim() !== '' && sharePaise(person.amount) === null)) {
        throw new Error('Check the share amounts.');
      }
      if (remaining < 0) throw new Error('Shares can’t exceed the bill.');
    }
    if (method === 'percent') {
      if (percentParts.some(part => percentBps(custom[part.memberId] ?? '') === null) || percentTotal !== 10_000) {
        throw new Error('Percentages must add up to 100%.');
      }
      if (guests.some(person => !parseMoney(person.amount))) throw new Error('Check the one-off amounts.');
      if (baseTotal <= 0) throw new Error('One-off shares must be below the bill.');
    }
    if (method === 'share') {
      if (shareParts.some(part => weight(custom[part.memberId] ?? '') === null) || !shareTotal) {
        throw new Error('Enter whole-number shares for each selected person.');
      }
      if (guests.some(person => !parseMoney(person.amount))) throw new Error('Check the one-off amounts.');
      if (baseTotal <= 0) throw new Error('One-off shares must be below the bill.');
    }
    if (rounded === null) throw new Error(roundingOverflow);
    if (!active.some(member => member.id === effectivePayerId)) throw new Error('Choose a payer in this group.');
    let payers: Share[] | undefined;
    if (payerMode) {
      if (active.some(member => (payerAmounts[member.id] ?? '').trim() !== '' && parseMoney(payerAmounts[member.id] ?? '') === null)) {
        throw new Error('Check the paid amounts.');
      }
      if (payerTotal !== amount) throw new Error('Paid amounts must add up to the bill.');
      payers = payerParts.filter(part => part.amount > 0);
      if (!payers.length) throw new Error('Choose who paid in this group.');
    }
    const values = { groupId, revision: group.revision, description, category, amount, date, payerId: effectivePayerId,
      method, rounding, shares, payers, guests: guestShares, items: receiptItems.length ? receiptItems : undefined,
      attachments: attachments.length ? attachments : null };
    return save(editing
      ? { type: 'reviseExpense', ...values, id: editing.id, version: editing.version }
      : { type: 'addExpense', ...values });
  }} disabled={uploading}>
    {editing && <p className="hint">Saving keeps the current version in the expense history.</p>}
    <details className="scan-receipt natural-entry">
      <summary>Describe the expense</summary>
      <label>Expense sentence
        <textarea maxLength={280} rows={2} placeholder="Rahul paid ₹900 for lunch, split with Priya"
          value={naturalText} onChange={event => { setNaturalText(event.target.value); setNaturalNote(''); }}/>
      </label>
      <button type="button" className="secondary" onClick={applyNatural}>Parse draft</button>
      {naturalNote && <p role="status" className="hint">{naturalNote}</p>}
      <p className="hint">Creates an editable draft only. Nothing is saved until you review and press Save.</p>
    </details>
    <label>Amount ({group.currency})<div className="amount-field"><span>{currencySymbol(group.currency)}</span>
      <input aria-label={`Amount (${group.currency})`} required inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={e => changeAmount(e.target.value)}/>
    </div></label>
    <label>Description<input required maxLength={90} placeholder="What was it for?" value={description} onChange={e => setDescription(e.target.value)}/></label>
    <ReceiptScan members={active} includedIds={included} currency={group.currency} disabled={uploading}
      onScanned={result => {
        if (result.amount !== null) changeAmount(asText(result.amount));
        if (result.description) setDescription(result.description);
      }}
      onItemsChange={setReceiptItems}
      onApplyShares={next => {
        if (!next.length) return;
        setMethod('exact'); setDerived(null);
        setIncluded(next.map(part => part.memberId));
        setCustom(Object.fromEntries(next.map(part => [part.memberId, asText(part.amount)])));
      }}/>
    <div className="field-pair">
      <label>Group<select value={groupId} disabled={!!editing} onChange={event => {
        const next = groups.find(g => g.id === event.target.value)!;
        const nextActive = next.members.filter(member => !member.removedAt);
        setGroupId(next.id); setPayer(next.viewerId); setIncluded(nextActive.map(m => m.id)); setCustom({}); setDerived(null);
        setRounding(next.expenseRounding?.mode ?? 'none');
        setAttachments([]); setPayerMode(false); setPayerAmounts({}); setReceiptItems([]);
      }}>{groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
      {!payerMode && <label>Paid by<select value={payerId} onChange={e => setPayer(e.target.value)}>
        {active.map(m => <option key={m.id} value={m.id}>{who(group, m.id)}</option>)}
      </select></label>}
    </div>
    <fieldset><legend>Paid by</legend>
      <label className="checkbox-row"><input type="checkbox" role="switch" aria-label="Split payment across multiple payers"
        checked={payerMode} onChange={event => {
          const next = event.target.checked;
          setPayerMode(next);
          if (next) setPayerAmounts(Object.fromEntries(active.map(member => [member.id, member.id === payerId ? text : ''])));
          else setPayer(payerParts.find(part => part.amount > 0)?.memberId ?? payerId);
        }}/>Multiple people paid</label>
      {payerMode ? <>
        {active.map(member => <div className="participant payer-part" key={member.id}>
          <label><Avatar name={member.name}/>{who(group, member.id)}</label>
          <input aria-label={`${member.name} paid`} inputMode="decimal" placeholder="0"
            value={payerAmounts[member.id] ?? ''} onChange={event => setPayerAmounts({
              ...payerAmounts, [member.id]: event.target.value,
            })}/>
        </div>)}
        <small role="status" className={`remaining ${amount !== null && payerTotal === amount ? 'exact' : 'under'}`}>
          {money(payerTotal, group.currency)} of {amount !== null ? money(amount, group.currency) : '—'} assigned to payers
        </small>
      </> : null}
    </fieldset>
    <fieldset><legend>Split between</legend>
      <div className="segments">{(['equal', 'exact', 'percent', 'share'] as const).map(mode => <button type="button" key={mode}
        aria-pressed={method === mode} onClick={() => chooseMethod(mode)}>
        {mode === 'equal' ? 'Equally' : mode === 'exact' ? 'Exact amounts' : mode === 'percent' ? 'Percentages' : 'Shares'}
      </button>)}</div>
      <fieldset className="mt-4">
        <legend>Rounding{!editing && groupRounding !== 'none' &&
          <span className="hint"> · Group default: round {groupRounding}</span>}</legend>
        <div className="segments rounding">
          {(['none', 'up', 'down'] as const).map(mode => <button type="button" key={mode}
            aria-pressed={rounding === mode} onClick={() => setRounding(mode)}>
            {mode === 'none' ? 'No rounding' : mode === 'up' ? 'Round up' : 'Round down'}
          </button>)}
        </div>
        {rounding !== 'none' && <p aria-live="polite" className={rounded === null ? 'warning' : 'hint'}>
          {rounded === null ? roundingOverflow : rounded && payerBefore !== payerAfter
            ? `Payer’s share (${who(group, effectivePayerId)}): ${money(payerBefore, group.currency)} → ${money(payerAfter, group.currency)}. The bill total stays the same.`
            : 'Shares round to whole units. The first payer takes the difference.'}
        </p>}
      </fieldset>
      <div className="segments quick-pairs" aria-label="Quick split shortcuts">
        <button type="button" onClick={() => setIncluded(active.map(member => member.id))}>Everyone</button>
        <button type="button" onClick={() => setIncluded([group.viewerId])}>Only me</button>
        {active.filter(member => member.id !== group.viewerId).slice(0, 5).map(member =>
          <button type="button" key={member.id} onClick={() => setIncluded([group.viewerId, member.id])}>
            Me + {member.name}
          </button>)}
      </div>
      {active.map(m => {
        const selected = included.includes(m.id);
        const name = who(group, m.id);
        const equalShare = equal.find(s => s.memberId === m.id);
        const computed = (rounded?.shares ?? shares).find(s => s.memberId === m.id);
        return <div className="participant" key={m.id}><label>
          <input type="checkbox" checked={selected} onChange={() => {
            if (selected && derived === m.id) setDerived(null);
            setIncluded(selected ? included.filter(id => id !== m.id) : [...included, m.id]);
          }}/>
          <Avatar name={m.name}/>{name}</label>
          {selected && (method === 'equal' ? <span>{money(computed?.amount ?? 0, group.currency)}</span> :
            method === 'exact' ? <input aria-label={`${name} share`} placeholder={equalShare ? money(equalShare.amount, group.currency) : money(0, group.currency)} inputMode="decimal"
              value={custom[m.id] ?? ''} onChange={e => changeShare(m.id, e.target.value)}/> :
            method === 'percent' ? <span className="split-input"><input aria-label={`${name} percentage`} placeholder="0"
              inputMode="decimal" value={custom[m.id] ?? ''} onChange={e => setCustom({ ...custom, [m.id]: e.target.value })}/><small>%</small></span> :
            <span className="split-input"><input aria-label={`${name} shares`} placeholder="1" inputMode="numeric"
              value={custom[m.id] ?? ''} onChange={e => setCustom({ ...custom, [m.id]: e.target.value })}/><small>×</small></span>)}
          {selected && (method === 'percent' || method === 'share' || (method === 'exact' && rounded)) &&
            <small className="hint">{money(computed?.amount ?? 0, group.currency)}</small>}
        </div>;
      })}
      {method === 'exact' && amount !== null && <small role="status"
        className={`remaining ${remaining === 0 ? 'exact' : remaining > 0 ? 'under' : 'over'}`}>
        {money(Math.abs(remaining), group.currency)} {remaining < 0 ? 'over total' : 'left to split'}
      </small>}
      {method === 'exact' && remaining > 0 && <p className="hint">The unallocated rest counts as the payer’s own share.</p>}
      {method === 'percent' && <small role="status" className={`remaining ${percentTotal === 10_000 ? 'exact' : 'under'}`}>
        {formatPercent(percentTotal)}% of 100% assigned
      </small>}
      {method === 'share' && <small role="status" className={`remaining ${shareTotal ? 'exact' : 'under'}`}>
        {shareTotal} total share{shareTotal === 1 ? '' : 's'}
      </small>}
    </fieldset>
    <fieldset><legend>One-off people</legend>
      <p className="hint">For someone outside this group who shares only this bill. {who(group, effectivePayerId)} fronts their share until they pay it back.</p>
      {guests.map(person => {
        const share = (rounded?.guests ?? guestShares).find(candidate => candidate.id === person.id)?.amount ?? 0;
        return <div className="guest" key={person.id}>
          <div className="field-pair">
            <label>Name<input required maxLength={36} placeholder="Name" value={person.name}
              onChange={event => setGuests(guests.map(candidate => candidate.id === person.id
                ? { ...candidate, name: event.target.value } : candidate))}/></label>
            {method === 'equal'
              ? <label>Share<input readOnly aria-label={`${person.name || 'One-off'} share`} value={money(share, group.currency)}/></label>
              : <label>Share<input aria-label={`${person.name || 'One-off'} share`} inputMode="decimal" placeholder="₹0"
                  value={person.amount} onChange={event => setGuests(guests.map(candidate => candidate.id === person.id
                    ? { ...candidate, amount: event.target.value } : candidate))}/>
                  {rounded && <small>Rounded: {money(share, group.currency)}</small>}</label>}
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
      <p className="subtle"><time dateTime={expense.date}>{dateLabel(expense.date)}</time> · <span>{who(group, expense.payerId)} paid {money(expense.amount, group.currency)}</span></p>
      <ul aria-label="Original participant shares" className="mt-2">{expense.shares.map(share =>
        <li className="line" key={share.memberId}>{who(group, share.memberId)} <strong>{money(share.amount, group.currency)}</strong></li>
      )}</ul>
    </section>
  </div>;
}
