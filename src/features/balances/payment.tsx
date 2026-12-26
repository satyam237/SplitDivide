import { useState } from 'react';
import type { Group, Payment, Save } from '../../contracts/ledger';
import { money, parseMoney } from '../../domain/money';
import { who } from '../../ui/elements';
import { Form } from '../../ui/form';
import { UpiHandoff } from './upi';

export function PaymentForm({ group, payment, save }: { group: Group; payment: Payment; save: Save }) {
  const [text, setText] = useState(String(payment.amount / 100));
  const amount = parseMoney(text);
  const { from, to } = payment;
  return <Form label="Record payment" submit={() => {
    if (!amount || amount > payment.amount) throw new Error(`Enter an amount up to ${money(payment.amount, group.currency)}.`);
    return save({ type: 'recordPayment', groupId: group.id, revision: group.revision, from, to, amount });
  }}>
    <h3>{who(group, from)} → {who(group, to)} · {group.name}</h3>
    {group.settlement?.mode === 'leader' && <p className="hint">Through the group leader · {who(group, group.settlement.creatorId)}</p>}
    <label>Amount paid ({group.currency})<input aria-label={`Amount paid (${group.currency})`} type="text" inputMode="decimal" required value={text} onChange={e => setText(e.target.value)}/></label>
    {amount && amount <= payment.amount && <p>Remaining on this suggestion: <strong>{money(payment.amount - amount, group.currency)}</strong></p>}
    {group.currency === 'INR' && from === group.viewerId && !!amount && amount <= payment.amount &&
      <UpiHandoff name={who(group, to)} amount={amount}/>}
    <p className="hint">Only record a payment that already happened. Recording it won’t transfer money.</p>
  </Form>;
}
