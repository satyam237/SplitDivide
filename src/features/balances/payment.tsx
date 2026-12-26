import { useState } from 'react';
import type { Group, Payment, Save } from '../../contracts/ledger';
import { checkPayment, money, parseMoney, positions } from '../../domain/money';
import { who } from '../../ui/elements';
import { Form } from '../../ui/form';

export function PaymentForm({ group, payment, save, stale }: {
  group: Group; payment: Payment; save: Save; stale: boolean;
}) {
  // A suggestion identifies the debt, not necessarily the person who sent the money.
  const { to, from: suggested } = payment;
  const receiving = to === group.viewerId;
  const [from, setFrom] = useState(receiving ? suggested : group.viewerId);
  const [amounts, setAmounts] = useState<Record<string, string>>({ [suggested]: String(payment.amount / 100) });
  const balances = positions(group);
  const outstanding = balances.find(m => m.id === to)?.net ?? 0;
  const debtors = balances.filter(m => m.net < 0);
  const allocations = Object.entries(amounts).map(([memberId, text]) => ({ memberId, amount: parseMoney(text) ?? 0 }));
  const total = allocations.reduce((sum, part) => sum + part.amount, 0);
  const covering = allocations.some(part => part.memberId !== from);
  const overpaid = debtors.find(m => (parseMoney(amounts[m.id] ?? '') ?? 0) > -m.net);

  function toggle(id: string, owed: number) {
    const next = { ...amounts };
    if (id in next) delete next[id];
    else {
      const available = Math.min(owed, outstanding - total);
      next[id] = available > 0 ? String(available / 100) : '';
    }
    setAmounts(next);
  }

  return <Form disabled={stale} label="Record payment" submit={() => {
    if (!allocations.length) throw new Error('Choose whose balance to reduce.');
    if (allocations.length > 50) throw new Error('Cover at most 50 people in a payment.');
    if (allocations.some(p => !p.amount)) throw new Error('Enter a positive amount with at most two decimal places for each person.');
    if (overpaid) throw new Error(`Enter at most ${money(-overpaid.net)} for ${overpaid.name}.`);
    if (total > outstanding) throw new Error(`The recipient can receive at most ${money(outstanding)}.`);
    const transfer = { from, to, amount: total, ...(covering ? { allocations } : {}) };
    checkPayment(group, transfer);
    return save({ type: 'recordPayment', groupId: group.id, revision: group.revision, ...transfer });
  }}>
    {stale && <p role="alert" className="warning">This group changed. Reopen the payment to review the latest balances.</p>}
    <h3>{who(group, from)} → {who(group, to)} · {group.name}</h3>
    {receiving && <label>Paid by<select value={from} onChange={e => setFrom(e.target.value)}>
      {balances.filter(m => m.id !== to).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select></label>}
    <fieldset>
      <legend>{receiving ? 'Whose balances did this cover?' : 'Pay on behalf'}</legend>
      <p className="hint mt-1 mb-2">Select each person and enter how much of their group balance was paid.</p>
      {debtors.map(({ id, name, net }) => {
        const selected = id in amounts;
        const label = id === group.viewerId ? 'You' : name;
        const value = selected ? parseMoney(amounts[id]) : null;
        return <div className="participant border-t border-[var(--line)]" key={id}>
          <label><input type="checkbox" aria-label={label} checked={selected} onChange={() => toggle(id, -net)}/>
            <span>{label}<small>{value && value <= -net ? `${money(-net - value)} left of ${money(-net)}` : `${money(-net)} outstanding`}</small></span>
          </label>
          {selected && <input aria-label={id === from ? 'Amount paid (INR)' : `Amount for ${label} (INR)`}
            inputMode="decimal" placeholder="₹0" required value={amounts[id]}
            onChange={e => setAmounts({ ...amounts, [id]: e.target.value })}/>}
        </div>;
      })}
    </fieldset>
    <div role="status" className="rounded-xl bg-[var(--tint)] p-4">
      <p className="flex justify-between gap-3"><strong>Total to {who(group, to)}</strong><strong>{money(total)}</strong></p>
      {total > 0 && allocations.length === 1 && allocations[0].memberId === suggested && total <= payment.amount &&
        <p className="hint mt-1">Remaining on this suggestion: <strong>{money(payment.amount - total)}</strong></p>}
      {total > outstanding && <p className="error">Over the recipient’s balance by {money(total - outstanding)}.</p>}
      {covering && <p className="hint mt-2">Only the selected balances are credited. Nobody will owe the sender for covering them.</p>}
    </div>
    <p className="hint">Only record a payment that already happened. No money will be transferred.</p>
  </Form>;
}
