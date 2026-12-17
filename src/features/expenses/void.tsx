import { useState } from 'react';
import type { Expense, Group, Save } from '../../contracts/ledger';
import { money } from '../../domain/money';
import { Form } from '../../ui/form';

export function VoidExpense({ group, expense, save }: { group: Group; expense: Expense; save: Save }) {
  const [reason, setReason] = useState('');
  return <Form label="Void expense" submit={() => save({
    type: 'voidExpense', groupId: group.id, revision: group.revision,
    id: expense.id, version: expense.version, reason,
  })}>
    <p>Void <strong>{expense.description}</strong> ({money(expense.amount, group.currency)})? It stops affecting balances and suggested payments.</p>
    <label>Reason<input required maxLength={200} placeholder="Why is this bill wrong?" value={reason} onChange={e => setReason(e.target.value)}/></label>
    <p className="hint">The expense and its history stay visible, and a void can’t be undone.</p>
  </Form>;
}
