import { useState } from 'react';
import type { Group, PaymentEntry, Save } from '../../contracts/ledger';
import { money } from '../../domain/money';
import { who } from '../../ui/elements';
import { Form } from '../../ui/form';

export function VoidPayment({ group, payment, save }: { group: Group; payment: PaymentEntry; save: Save }) {
  const [reason, setReason] = useState('');
  return <Form label="Void payment" submit={() => save({
    type: 'voidPayment', groupId: group.id, revision: group.revision,
    id: payment.id, version: payment.version, reason,
  })}>
    <p>Void the {money(payment.amount, group.currency)} payment from {who(group, payment.from)} to {who(group, payment.to)}?</p>
    <label>Reason<input required maxLength={200} placeholder="Why is this payment wrong?" value={reason} onChange={e => setReason(e.target.value)}/></label>
    <p className="hint">Balances and suggested payments are recalculated, and a settled group reopens if this changes what is owed. The payment stays visible with its reason, and a void can’t be undone.</p>
  </Form>;
}
