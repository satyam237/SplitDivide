import { Eye, EyeOff } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { savePassword } from './auth';

export function PasswordField({ creating, busy }: { creating: boolean; busy: boolean }) {
  const id = useId();
  const [shown, show] = useState(false);
  return <div>
    <label htmlFor={id}>{creating ? 'New password' : 'Password'}</label>
    <div className="relative">
      <input id={id} name="password" type={shown ? 'text' : 'password'} required readOnly={busy}
        autoComplete={creating ? 'new-password' : 'current-password'} minLength={creating ? 8 : undefined}
        aria-describedby={creating ? `${id}-hint` : undefined} style={{ paddingRight: 48 }}/>
      <button type="button" className="absolute bottom-0 right-0 grid size-12 place-items-center rounded-xl text-[var(--soft)]"
        aria-label={shown ? 'Hide password' : 'Show password'} onClick={() => show(!shown)}>
        {shown ? <EyeOff size={19}/> : <Eye size={19}/>}
      </button>
    </div>
    {creating && <p className="hint mt-2" id={`${id}-hint`}>Use at least 8 characters.</p>}
  </div>;
}

export function PasswordEditor({ done, cancel }: { done: () => void; cancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    setBusy(true);
    setError('');
    if (await savePassword(password)) done();
    else {
      setError('Couldn’t update your password. Try a different password or sign in again.');
      setBusy(false);
    }
  }
  return <form method="post" onSubmit={submit} className="grid gap-4">
    <PasswordField creating busy={busy}/>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="flex flex-wrap gap-4">
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
      <button className="text-action" type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

export function PasswordSettings() {
  const [state, setState] = useState<'idle' | 'edit' | 'saved'>('idle');
  if (state === 'edit') return <PasswordEditor done={() => setState('saved')} cancel={() => setState('idle')}/>;
  return <div>
    {state === 'saved' && <p className="subtle" role="status">Password updated.</p>}
    <button type="button" className="secondary" onClick={() => setState('edit')}>Set or change password</button>
  </div>;
}
