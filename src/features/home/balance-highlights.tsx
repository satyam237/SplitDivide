import Link from 'next/link';
import { useMemo } from 'react';
import { ArrowDownLeft, ArrowUpRight, Mail } from 'lucide-react';
import type { Currency, Group } from '../../contracts/ledger';
import type { SocialClient, SocialPeer } from '../../contracts/messaging';
import { useSocialState } from '../../client/use-social';
import { balanceHighlights, reminderEmail, type CurrencyHighlight } from '../../domain/balance-highlights';
import { money } from '../../domain/money';
import { Avatar } from '../../ui/elements';

type Direction = 'collect' | 'pay';

function HighlightCard({ direction, balance, currency }: {
  direction: Direction; balance: CurrencyHighlight[Direction]; currency: Currency;
}) {
  const collect = direction === 'collect';
  const Icon = collect ? ArrowDownLeft : ArrowUpRight;
  const group = balance?.groups.length === 1 ? balance.groups[0] : undefined;
  return <article className="panel flex min-w-0 flex-col gap-3 p-4">
    <h3 className="flex items-center gap-2 text-sm font-semibold tracking-normal">
      <span className={`grid size-7 shrink-0 place-items-center rounded-full ${collect ? 'credit bg-[#e0f3e5]' : 'debit bg-[#ffedda]'}`}>
        <Icon size={17} aria-hidden="true"/>
      </span>
      {collect ? 'Largest to collect' : 'Largest to pay'}
    </h3>
    {!balance ? <p className="hint">{collect ? 'No payments to collect.' : 'No payments to make.'}</p> : <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-center gap-2">
          <Avatar name={balance.name}/>
          <strong className="leading-tight">{balance.name}</strong>
        </div>
        <strong className={`text-xl tabular-nums ${collect ? 'credit' : 'debit'}`}>{money(balance.amount, currency)}</strong>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {group ? <Link prefetch={false} className="inline-flex min-h-11 min-w-0 items-center text-sm font-semibold underline underline-offset-4 wrap-anywhere"
          href={`/?group=${group.id}&tab=balances`} aria-label={`View balances for ${group.name}`}>{group.name}</Link>
          : <p className="subtle text-sm">Across {balance.groups.length} groups</p>}
        {collect && <a className="secondary" href={reminderEmail(balance, currency)}>
          <Mail aria-hidden="true"/>Nudge by email
        </a>}
      </div>
      {collect && <p className="subtle text-xs">{balance.email ? 'Opens a draft in your email app.'
        : 'Opens a draft in your email app. Add their email address before sending.'}</p>}
    </>}
  </article>;
}

export function BalanceHighlights({ groups, peers }: { groups: Group[]; peers?: SocialPeer[] }) {
  const highlights = useMemo(() => balanceHighlights(groups, peers), [groups, peers]);
  return <section className="mt-5" aria-labelledby="balance-highlights-title">
    <h2 id="balance-highlights-title" className="text-[var(--pine)]">Balance highlights</h2>
    {!highlights.length ? <p className="panel mt-3 p-4 subtle">No outstanding group payments.</p> : <>
      <p className="hint mt-1">Based on your groups’ current settlement plans.</p>
      {highlights.map(({ currency, collect, pay }) => <div className="mt-3" key={currency}>
        {highlights.length > 1 && <p className="subtle mb-2 text-sm font-semibold">{currency}</p>}
        <div className="grid gap-3 min-[600px]:grid-cols-2">
          <HighlightCard direction="collect" balance={collect} currency={currency}/>
          <HighlightCard direction="pay" balance={pay} currency={currency}/>
        </div>
      </div>)}
    </>}
  </section>;
}

export function SharedBalanceHighlights({ groups, client }: { groups: Group[]; client: SocialClient }) {
  const { state, error } = useSocialState(client);
  const peers = !error && state && 'peers' in state ? state.peers : undefined;
  return <BalanceHighlights groups={groups} peers={peers}/>;
}
