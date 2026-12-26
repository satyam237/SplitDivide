import { useMemo, useState } from 'react';
import type { Group, Save } from '../../contracts/ledger';
import { dateLabel } from '../../domain/dates';
import { money, myBalance, parseMoney } from '../../domain/money';
import { earlierPayments } from '../../domain/money/earlier-payments';
import { balanceText, who } from '../../ui/elements';
import { Form } from '../../ui/form';

export function EarlierPaymentForm({ group, initialCutoff, save }: {
  group: Group; initialCutoff: string; save: Save;
}) {
  const windows = useMemo(() => earlierPayments(group), [group]);
  const [cutoff, setCutoff] = useState(initialCutoff);
  const [pair, setPair] = useState(0);
  const [text, setText] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const selected = windows.find(option => option.before.id === cutoff);
  if (!selected) return <p className="sheet-body">This balance changed. Reopen the group to review it.</p>;
  const { after, payments, latestDate } = selected;
  const { from, to, amount: limit } = payments[pair];
  const value = text ?? String(limit / 100);
  const amount = parseMoney(value);
  const current = myBalance(group);
  const projected = current + (from === group.viewerId ? 1 : -1) * (amount ?? 0);
  const balance = (net: number) => net ? `${balanceText(net)} ${money(Math.abs(net), group.currency)}` : balanceText(net);

  return <Form label="Record earlier payment" submit={() => {
    if (!amount || amount > limit) throw new Error(`Enter an amount up to ${money(limit, group.currency)}.`);
    return save({ type: 'recordEarlierPayment', groupId: group.id, revision: group.revision,
      from, to, amount, beforeExpenseId: cutoff, date: date ?? latestDate });
  }}>
    <label>Paid before<select value={cutoff} onChange={event => {
      setCutoff(event.target.value);
      setPair(0);
      setText(null);
      setDate(null);
    }}>{windows.map(({ before }) => <option key={before.id} value={before.id}>
      {before.description} · {dateLabel(before.date)}
    </option>)}</select></label>
    <div>
      <p className="hint">Balance after {after.description} · {dateLabel(after.date)}</p>
      {payments.length === 1 ? <h3>{who(group, from)} → {who(group, to)} · {money(limit, group.currency)}</h3> :
        <label>Who paid whom?<select value={pair} onChange={event => {
          setPair(Number(event.target.value));
          setText(null);
        }}>{payments.map((payment, index) => <option key={index} value={index}>
          {who(group, payment.from)} → {who(group, payment.to)} · {money(payment.amount, group.currency)}
        </option>)}</select></label>}
    </div>
    <label>Amount paid ({group.currency})<input type="text" inputMode="decimal" required value={value}
      onChange={event => setText(event.target.value)}/></label>
    <label>Payment date<input type="date" min={after.date} max={latestDate} required value={date ?? latestDate}
      onChange={event => setDate(event.target.value)}/></label>
    <div className="grid gap-1 rounded-2xl bg-[var(--tint)] p-4 text-[var(--pine)]" aria-live="polite">
      <p className="hint">Now: {balance(current)}</p>
      {amount && amount <= limit ? <strong>After recording: {balance(projected)}</strong> :
        <span>Enter an amount up to {money(limit, group.currency)}.</span>}
    </div>
    <p className="hint">Only record money already sent or received. This won’t transfer money or change either expense.</p>
  </Form>;
}
