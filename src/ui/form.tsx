import { useState, type ReactNode } from 'react';
import { ZodError } from 'zod';

export function Form({ children, submit, label, disabled = false, destructive = false }: {
  children: ReactNode; submit: () => Promise<void>; label: string; disabled?: boolean; destructive?: boolean;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="form" onSubmit={async event => {
    event.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError('');
    try { await submit(); }
    catch (e) {
      if (e instanceof ZodError) setError('Check the highlighted values and try again.');
      else setError(e instanceof Error ? e.message : 'Could not save. Your draft is still here.');
    } finally { setBusy(false); }
  }}>
    <div className="form-body">{children}</div>
    <div className="form-actions">
      {error && <p className="error" role="alert">{error}</p>}
      <button className={destructive ? 'primary wide destructive' : 'primary wide'} type="submit" disabled={busy || disabled}>{busy ? 'Saving…' : label}</button>
    </div>
  </form>;
}
