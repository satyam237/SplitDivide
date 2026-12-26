import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';

export default function Sheet({ title, children, close, busy }: { title: string; children: ReactNode; close: () => void; busy: boolean }) {
  const parentTrigger = useRef<HTMLElement | null>(null);
  return <Dialog.Root open onOpenChange={open => { if (!open && !busy) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay"/>
      <Dialog.Content className="sheet" aria-describedby={undefined} onOpenAutoFocus={event => {
        // Programmatically opened sheets have no Radix trigger to restore focus to.
        const active = document.activeElement;
        parentTrigger.current = active instanceof HTMLElement && active.closest('[role="dialog"]') ? active : null;
        const input = (event.target as HTMLElement).querySelector('input');
        if (input) {
          event.preventDefault();
          input.focus({ preventScroll: true });
        }
      }} onCloseAutoFocus={event => {
        if (parentTrigger.current?.isConnected) {
          event.preventDefault();
          parentTrigger.current.focus();
        }
      }}>
        <div className="sheet-heading"><Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close className="icon-button" disabled={busy} aria-label="Close"><X size={22}/></Dialog.Close></div>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
