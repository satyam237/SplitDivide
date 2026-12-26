import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { upiLink } from '../../domain/upi';
import { money } from '../../domain/money';

export function UpiHandoff({ name, amount }: { name: string; amount: number }) {
  const [address, setAddress] = useState('');
  const link = upiLink(address, name, amount);
  return <details className="handoff">
    <summary>Pay with UPI</summary>
    <label>Recipient’s UPI ID
      <input type="text" autoCapitalize="none" autoComplete="off" spellCheck={false}
        maxLength={193} placeholder="name@bank" value={address} onChange={e => setAddress(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }}/>
    </label>
    {address && !link && <p className="error">Check the UPI ID, including the part after @.</p>}
    {link && <a className="secondary" href={link} rel="noreferrer">Open UPI app · {money(amount)} <ExternalLink size={16}/></a>}
    <p className="hint">Confirm {name}’s UPI ID and the recipient shown by your payment app.
      Only record a payment here after it succeeds. If no app opens, pay manually.</p>
  </details>;
}
