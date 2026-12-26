import type { Entry, Group } from '../../contracts/ledger';
import { change, expensePayers, roundingAdjustment } from '../../domain/money';
import { chronologicalEntries } from '../../domain/money/earlier-payments';

type LedgerLine = {
  entry: Entry;
  paid: number;
  share: number;
  oneOff: number;
  adjustment: number;
  impact: number;
  balance: number;
};

export function memberLedger(group: Group, id: string) {
  const lines: LedgerLine[] = [];
  const totals = { paid: 0, share: 0, sent: 0, received: 0, adjustment: 0 };
  for (const entry of chronologicalEntries(group)) {
    let paid = 0, share = 0, oneOff = 0, adjustment = 0;
    if (entry.kind === 'payment') {
      if (entry.from !== id && entry.to !== id) continue;
      if (!entry.voided) totals[entry.from === id ? 'sent' : 'received'] += entry.amount;
    } else {
      paid = expensePayers(entry).find(part => part.memberId === id)?.amount ?? 0;
      const allocation = entry.shares.find(part => part.memberId === id);
      if (!paid && !allocation) continue;
      // The primary payer covers one-off guests in the group balance.
      if (entry.payerId === id) {
        oneOff = entry.guests?.reduce((sum, guest) => sum + guest.amount, 0) ?? 0;
        adjustment = roundingAdjustment(entry);
      }
      share = (allocation?.amount ?? 0) + oneOff;
      if (!entry.voided) {
        totals.paid += paid;
        totals.share += share;
        totals.adjustment += adjustment;
      }
    }
    lines.push({ entry, paid, share, oneOff, adjustment, impact: change(entry, id), balance: 0 });
  }

  // chronologicalEntries keeps payments inserted before later expenses in effective order.
  // Display the latest balance first.
  let balance = 0;
  for (const line of lines) {
    balance += line.impact;
    line.balance = balance;
  }
  return { lines: lines.reverse(), totals };
}
