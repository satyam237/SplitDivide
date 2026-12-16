'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { isIdentityConfigured, requestCode, verifyCode } from './auth';

export { signOut } from './auth';

const resendDelay = 60_000;

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const id = useId();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'idle' | 'sending' | 'verifying' | 'done'>('idle');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const inFlight = useRef(false);
  const moveFocus = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const enteringCode = sentTo !== '';
  const busy = phase !== 'idle';

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    input.current?.focus();
  }, [enteringCode]);

  useEffect(() => {
    if (!retryAt) return;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 250);
    return () => window.clearInterval(timer);
  }, [retryAt]);

  async function send(address: string) {
    if (inFlight.current || Date.now() < retryAt) return;
    inFlight.current = true;
    setPhase('sending');
    setError('');
    setStatus('');
    const result = await requestCode(address);
    if (result !== 'failed') {
      setRetryAt(Date.now() + resendDelay);
      setSeconds(resendDelay / 1000);
    }
    if (result === 'sent') {
      if (enteringCode) input.current?.focus();
      else moveFocus.current = true;
      setSentTo(address);
      setCode('');
      setStatus(enteringCode ? 'A new code was sent.' : 'Check your email for the code.');
    } else {
      setError(result === 'limited'
        ? 'Too many code requests. Wait a minute and try again.'
        : 'Could not send a code. Check your email address or connection and try again.');
      input.current?.focus();
    }
    setPhase('idle');
    inFlight.current = false;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    if (!enteringCode) {
      await send(email.trim());
      return;
    }
    inFlight.current = true;
    setPhase('verifying');
    setError('');
    setStatus('');
    if (!await verifyCode(sentTo, code)) {
      setError('Could not verify the code. Check your connection and use the latest code, or request a new one.');
      input.current?.focus();
      input.current?.select();
      setPhase('idle');
      inFlight.current = false;
      return;
    }
    setPhase('done');
    setCode('');
    setStatus('Signed in.');
    onSignedIn();
  }

  function changeEmail() {
    moveFocus.current = true;
    setSentTo('');
    setCode('');
    setError('');
    setStatus('');
  }

  return <section className="panel profile-panel mx-auto" aria-labelledby={`${id}-heading`}>
    <div className="px-6 pt-6">
      <h1 id={`${id}-heading`}>Sign in to shared groups</h1>
    </div>
    {isIdentityConfigured() ? <form className="form" method="post" onSubmit={submit}>
      <div className="form-body">
        <p className="subtle" id={`${id}-instructions`}>{enteringCode
          ? <>Enter the latest one-time code sent to <strong>{sentTo}</strong>.</>
          : 'We’ll email you a one-time code. No password needed.'}</p>
        {enteringCode ? <label>
          One-time code
          <input key="code" ref={input} type="text" inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]{6,10}" title="Enter the digits from your email" maxLength={10} required
            aria-describedby={`${id}-instructions`} value={code} readOnly={busy}
            onChange={event => { setCode(event.target.value); setError(''); }}/>
        </label> : <label>
          Email address
          <input key="email" ref={input} type="email" inputMode="email" autoComplete="email"
            autoCapitalize="none" spellCheck={false} maxLength={254} required
            aria-describedby={`${id}-instructions`} value={email} readOnly={busy}
            onChange={event => { setEmail(event.target.value); setError(''); }}/>
        </label>}
        {enteringCode && <div className="flex flex-wrap gap-x-4 gap-y-2">
          <button className="text-action" type="button" disabled={busy || seconds > 0}
            onClick={() => void send(sentTo)}>Resend code</button>
          <button className="text-action" type="button" disabled={busy} onClick={changeEmail}>Use a different email</button>
        </div>}
        <div className={status ? 'subtle' : 'sr-only'} role="status">{status}</div>
        {seconds > 0 && <p className="hint">You can request another code in {seconds}s.</p>}
      </div>
      <div className="form-actions">
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary wide" type="submit" disabled={busy || (!enteringCode && seconds > 0)}>
          {phase === 'sending' ? 'Sending…' : phase === 'verifying' ? 'Verifying…' : phase === 'done' ? 'Signed in' : enteringCode ? 'Verify code' : 'Send code'}
        </button>
      </div>
    </form> : <p className="subtle px-6 pb-6">Shared sign-in is not configured. You can still use the device-only preview.</p>}
  </section>;
}
