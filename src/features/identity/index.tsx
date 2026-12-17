'use client';

import { Mail, Smartphone } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Logo } from '../../ui/elements';
import {
  authenticateEmail, availableProviders, internationalPhone, isIdentityConfigured, requestCode,
  startGoogle, usesEmailLinks, verifyCode, type EmailAction, type Result,
} from './auth';
import { PasswordField } from './password';

export { signOut } from './auth';

type Mode = EmailAction | 'phone';
const titles = {
  login: 'Sign in to shared groups', signup: 'Create your account', reset: 'Reset your password',
  email: 'Sign in by email', phone: 'Sign in by phone',
};

function GoogleMark() {
  return <svg aria-hidden="true" viewBox="0 0 24 24">
    <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.56c2.08-1.92 3.28-4.74 3.28-8.09Z"/>
    <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.56-2.76c-.99.66-2.25 1.06-3.72 1.06-2.86 0-5.29-1.93-6.16-4.53H2.19v2.84A11 11 0 0 0 12 23Z"/>
    <path fill="#FBBC05" d="M5.84 14.11a6.6 6.6 0 0 1 0-4.22V7.05H2.19a11 11 0 0 0 0 9.9l3.65-2.84Z"/>
    <path fill="#EA4335" d="M12 5.36c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.54 10.54 0 0 0 12 1a11 11 0 0 0-9.81 6.05l3.65 2.84C6.71 7.29 9.14 5.36 12 5.36Z"/>
  </svg>;
}

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const id = useId();
  const [providers, setProviders] = useState({ google: false, phone: false });
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [openingGoogle, setOpeningGoogle] = useState(false);
  const busy = submitting || openingGoogle;
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const moveFocus = useRef(false);
  const sms = mode === 'phone';
  const links = mode === 'reset' || (!sms && usesEmailLinks());
  const sent = Boolean(sentTo);
  const enteringCode = sent && !links;
  const login = mode === 'login';
  const signup = mode === 'signup';

  useEffect(() => {
    let pending: AbortController | undefined;
    function refreshProviders() {
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      void availableProviders(signal).then(result => {
        if (!signal.aborted) setProviders(result);
      });
    }
    function restore(event: PageTransitionEvent) {
      // Back from Google can restore the page with the redirect still marked busy.
      if (event.persisted) setOpeningGoogle(false);
    }
    refreshProviders();
    window.addEventListener('focus', refreshProviders);
    window.addEventListener('pageshow', restore);
    return () => {
      pending?.abort();
      window.removeEventListener('focus', refreshProviders);
      window.removeEventListener('pageshow', restore);
    };
  }, []);

  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (codeInput.current ?? heading.current)?.focus();
  }, [mode, sent]);

  useEffect(() => {
    if (!seconds) return;
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [seconds]);

  function switchMode(next: Mode) {
    moveFocus.current = true;
    setError('');
    setSentTo('');
    setMode(next);
  }

  async function google() {
    setOpeningGoogle(true);
    setError('');
    if (!await startGoogle()) {
      setError('Couldn’t start Google sign-in. Try again or use email.');
      setOpeningGoogle(false);
    }
  }

  async function send(password: string) {
    const destination = sentTo || (sms ? phone.replace(/[\s()-]/g, '') : email.trim());
    if (sms && !internationalPhone.test(destination)) {
      setError('Enter a phone number with its country code, starting with +.');
      return;
    }
    setSubmitting(true);
    setError('');
    const result: Result = sms || (sent && mode !== 'reset')
      ? await requestCode(destination, sms)
      : await authenticateEmail(mode, destination, password);
    setSubmitting(false);
    if (result === 'signed-in') return onSignedIn();
    if (result === 'sent' || result === 'limited') setSeconds(60);
    if (result === 'sent') {
      if (!sent) moveFocus.current = true;
      setSentTo(destination);
      if (codeInput.current) {
        codeInput.current.value = '';
        codeInput.current.focus();
      }
    } else if (result === 'limited') setError('Too many attempts. Please wait before trying again.');
    else if (result === 'weak') setError('Choose a stronger password and try again.');
    else if (login) setError('Couldn’t sign in. Check your email and password, or reset your password.');
    else if (sms) setError('Couldn’t send a text. Check the number or sign in by email.');
    else setError('Couldn’t send the email. Check the address or try again later.');
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!enteringCode) {
      if (login || seconds === 0) await send(String(new FormData(event.currentTarget).get('password') ?? ''));
      return;
    }
    setSubmitting(true);
    setError('');
    const verified = await verifyCode(sentTo, codeInput.current?.value ?? '', sms);
    setSubmitting(false);
    if (verified) return onSignedIn();
    setError('Could not verify the code. Use the latest code or request another one.');
    codeInput.current?.select();
  }

  const action = { login: 'Sign in', signup: 'Create account', reset: 'Send reset link',
    phone: 'Send SMS code', email: links ? 'Send sign-in link' : 'Send code' }[mode];
  const title = sent ? links ? 'Check your email' : 'Enter your code' : titles[mode];

  return <section aria-labelledby={id} className="panel grid gap-5 p-5 sm:p-8">
    <Logo/>
    <h1 id={id} tabIndex={-1} ref={heading} className="text-[1.75rem] focus:outline-none">{title}</h1>
    {!isIdentityConfigured() ? <p className="subtle">Shared sign-in is not configured. You can still use the device-only preview.</p> : <>
      <form className="grid gap-4" method="post" onSubmit={submit}>
        {sent ? <>
          <p className="subtle" role="status">{links
            ? <>If the address is eligible, open the latest link sent to <strong>{sentTo}</strong> in this browser.</>
            : <>Enter the latest code sent to <strong>{sentTo}</strong>.</>}</p>
          {enteringCode && <label>One-time code<input ref={codeInput} type="text" autoComplete="one-time-code"
            inputMode="numeric" pattern="[0-9]{6,10}" title="Enter the digits from your message" maxLength={10} required readOnly={busy}/></label>}
        </> : sms ? <>
          <label>Phone number<input type="tel" autoComplete="tel" placeholder="+91 98765 43210" maxLength={24}
            required value={phone} readOnly={busy} onChange={event => setPhone(event.target.value)}/></label>
          <p className="hint">Include your country code. A new phone number creates a separate account, not a link to an email account.</p>
        </> : <>
          {mode === 'reset' && <p className="subtle">We’ll email you a link to choose a new password.</p>}
          {mode === 'email' && <p className="subtle">We’ll email you a {links ? 'sign-in link' : 'one-time code'}. No password needed.</p>}
          <label>Email address<input type="email" inputMode="email" autoComplete="email" autoCapitalize="none"
            spellCheck={false} maxLength={254} required readOnly={busy} value={email}
            onChange={event => { setEmail(event.target.value); setError(''); }}/></label>
          {(login || signup) && <PasswordField key={mode} creating={signup} busy={busy}/>}
          {login && <button type="button" className="text-action -my-3 justify-self-end" disabled={busy}
            onClick={() => switchMode('reset')}>Forgot password?</button>}
        </>}
        {error && <p className="error text-sm" role="alert">{error}</p>}
        <button className="primary min-h-12" type="submit" disabled={busy || (!login && !enteringCode && seconds > 0)}>
          {submitting ? 'Please wait…' : enteringCode ? 'Verify code' : sent ? 'Resend link' : action}
        </button>
        {enteringCode && <button type="button" className="text-action justify-self-center" disabled={busy || seconds > 0}
          onClick={() => void send('')}>Resend code</button>}
        {!login && seconds > 0 && <p className="hint text-center">You can request another message in {seconds}s.</p>}
      </form>
      {(login || (signup && !sent && providers.google)) && <>
        <div className="flex items-center gap-3 text-sm text-[var(--soft)]"><hr className="grow border-[var(--line)]"/>or<hr className="grow border-[var(--line)]"/></div>
        {providers.google && <button type="button" className="secondary" disabled={busy} onClick={google}>
          <GoogleMark/>{openingGoogle ? 'Opening Google…' : 'Continue with Google'}
        </button>}
      </>}
      {login ? <>
        <div className="grid gap-3">
          <button type="button" className="secondary" disabled={busy} onClick={() => switchMode('email')}>
            <Mail/>{usesEmailLinks() ? 'Use an email link' : 'Use an email code'}
          </button>
          {providers.phone && <button type="button" className="secondary" disabled={busy} onClick={() => switchMode('phone')}>
            <Smartphone/>Use a phone number
          </button>}
        </div>
        <div className="subtle flex flex-wrap items-center justify-center gap-x-2">New here?
          <button type="button" className="text-action" disabled={busy} onClick={() => switchMode('signup')}>Create account</button>
        </div>
      </> : <div className="flex flex-wrap justify-center gap-x-5">
        {sent && <button type="button" className="text-action" disabled={busy} onClick={() => switchMode(mode)}>
          {sms ? 'Change number' : 'Change email'}
        </button>}
        <button type="button" className="text-action" disabled={busy} onClick={() => switchMode('login')}>Back to sign in</button>
      </div>}
    </>}
  </section>;
}
