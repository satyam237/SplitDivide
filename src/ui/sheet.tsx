import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';

export default function Sheet({ title, children, close, busy }: { title: string; children: ReactNode; close: () => void; busy: boolean }) {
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
