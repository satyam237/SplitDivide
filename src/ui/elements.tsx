import * as Dialog from '@radix-ui/react-dialog';
import { ArrowLeftRight, BedDouble, CarFront, Lightbulb, Receipt, ShoppingBasket, Utensils, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Entry, Group, Member } from '../contracts/ledger';
import { money } from '../domain/money';

export function Logo() {
  return <span className="brand"><svg width="36" height="36" viewBox="0 0 40 40" aria-hidden="true">
    <rect width="40" height="40" rx="13" fill="currentColor"/>
    <path d="M8 21C8 11 14 8 29 8L18 21Z" fill="var(--lime)"/><path d="M32 19c0 10-6 13-21 13l11-13Z" fill="white"/>
  </svg>Splitdvide</span>;
}

export function GroupArt({ theme }: { theme: Group['theme'] }) {
  return <svg className="art" aria-hidden="true" viewBox="0 0 64 64" fill="none">
    {theme === 'trip' ? <>
      <path fill="#bce9ed" d="M0 0h64v64H0z"/><circle cx="44" cy="20" r="10" fill="#ffb850"/>
      <path fill="#429da1" d="M0 35h64v29H0z"/><path fill="#ffe1a2" d="M0 43q26-2 41 8t23 5v8H0z"/>
      <path d="M19 48q10-11 7-26" stroke="#714936" strokeWidth="4"/>
      <path fill="#125947" d="M26 23Q9 8 3 29q7-6 19-5-12 2-10 15 6-10 15-14l10 9q1-10-7-12l11-6q-7-5-14 3-1-11-13-11z"/>
      <path d="M45 41h11m-22 3h6" stroke="white" strokeLinecap="round"/>
    </> : theme === 'home' ? <>
      <path fill="#e6e0ff" d="M0 0h64v64H0z"/><circle cx="15" cy="17" r="7" fill="#ffbf7e"/>
      <path fill="#9da7cf" d="M0 46q32-13 64 0v18H0z"/><path fill="#fff7db" d="M14 28l17-14 19 14v24H14z"/>
      <path fill="#7860af" d="M7 30L31 9l26 21h-9L31 17 16 30zm20 7h9v15h-9z"/>
      <path fill="#e89266" d="M17 34h6v7h-6zm23 0h6v7h-6z"/><path stroke="#635583" strokeWidth="2" d="M9 53h48"/>
    </> : theme === 'food' ? <>
      <path fill="#ffdfbd" d="M0 0h64v64H0z"/><circle cx="32" cy="32" r="24" fill="#f9f7f0"/>
      <circle cx="32" cy="32" r="19" fill="#ce6c3e"/><circle cx="32" cy="32" r="16" fill="#ffbe53"/>
      <path d="M19 21l26 22M16 37l32-10M29 48l6-32" stroke="#fdf5d1" strokeWidth="1.5"/>
      <g fill="#b84131"><circle cx="29" cy="23" r="4"/><circle cx="40" cy="34" r="4"/><circle cx="25" cy="39" r="4"/></g>
    </> : <>
      <path fill="#ddedbf" d="M0 0h64v64H0z"/><path d="M14 26h36v25H14z" fill="#26725b"/><path d="M22 26v-4a10 10 0 1 1 20 0v4M23 36h18" stroke="#e6ad42" strokeWidth="5"/>
    </>}
  </svg>;
}

export function Avatar({ name }: { name: string }) {
  return <span aria-hidden="true" className={`avatar hue-${name.charCodeAt(0) % 4}`}>{name.slice(0, 1).toLocaleUpperCase()}</span>;
}

export function Members({ members }: { members: Member[] }) {
  return <span className="avatars">{members.slice(0, 3).map(m => <Avatar key={m.id} name={m.name}/>)}
    {members.length > 3 && <span className="avatar">+{members.length - 3}</span>}</span>;
}

const icons = { Food: Utensils, Groceries: ShoppingBasket, Stay: BedDouble, Travel: CarFront, Bills: Lightbulb, Other: Receipt, Payment: ArrowLeftRight };
export function EntryIcon({ entry }: { entry: Entry }) {
  const key = entry.kind === 'payment' ? 'Payment' : entry.category;
  const Icon = icons[key];
  return <span className={`entry-icon ${key}`}><Icon aria-hidden size={21}/></span>;
}

export function balanceText(net: number) {
  return net > 0 ? 'You’re owed' : net < 0 ? 'You owe' : 'Settled up';
}
export function Balance({ net }: { net: number }) {
  return <span className={`balance ${net > 0 ? 'credit' : net < 0 ? 'debit' : ''}`}>
    <small>{balanceText(net)}</small>{net !== 0 && <strong>{money(Math.abs(net))}</strong>}
  </span>;
}
export function who(group: Group, id: string) {
  return id === group.viewerId ? 'You' : group.members.find(m => m.id === id)?.name ?? 'Unknown';
}

export function Sheet({ title, children, close, busy }: { title: string; children: ReactNode; close: () => void; busy: boolean }) {
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay"/>
      <Dialog.Content className="sheet" aria-describedby={undefined} onOpenAutoFocus={event => {
        const input = (event.target as HTMLElement).querySelector('input');
        if (input) {
          event.preventDefault();
          input.focus({ preventScroll: true });
        }
      }}>
        <div className="sheet-heading"><Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon-button" disabled={busy} aria-label="Close"><X size={22}/></Dialog.Close></div>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
