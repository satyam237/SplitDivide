import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { clearOffline } from '../../client/offline';
import { createSharedClient, type SharedClient } from '../../client/shared';
import { Logo } from '../../ui/elements';
import { hasVerifiedIdentity } from '../../contracts/identity';
import { browserClient, finishAuthRedirect, signOut } from './auth';
import { PasswordEditor } from './password';
import { SignIn } from './index';

type Scope = { key: number; token: string | null; client: SharedClient; cache: QueryClient; hasEmail: boolean };

export function SharedWorkspace({ Workspace }: {
  Workspace: ComponentType<{ shared: SharedClient; provider: SupabaseClient; logOut: (everywhere?: boolean) => Promise<void>; hasEmail: boolean }>;
}) {
  const [state, setState] = useState<{ provider: SupabaseClient; scope: Scope | null }>();
  const [problem, setProblem] = useState('');
  const [linkError, setLinkError] = useState('');
  const [recoveryId, setRecoveryId] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const current = useRef<Scope | null>(null);
  const rejected = useRef<string | null>(null);
  const serial = useRef(0);
  const ending = useRef(false);

  function clear() {
    const previous = current.current;
    current.current = null;
    if (!previous) return;
    previous.token = null;
    previous.cache.clear();
    void clearOffline(previous.client.accountId);
  }

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | undefined;

    void browserClient().then(async provider => {
      if (!active) return;
      const redirect = await finishAuthRedirect(provider);
      if (!active) return;
      setLinkError(redirect?.error ?? '');
      setRecoveryId(redirect?.recoveryId);
      const { data } = provider.auth.onAuthStateChange((event, session: Session | null) => {
        if (!active) return;
        const user = session?.user;
        if (event === 'SIGNED_OUT' || !session || !user || !hasVerifiedIdentity(user)) {
          clear();
          setRecoveryId(undefined);
          setState({ provider, scope: null });
          return;
        }
        if (ending.current || session.access_token === rejected.current) return;
        if (event === 'PASSWORD_RECOVERY') setRecoveryId(user.id);
        if (current.current?.client.accountId === user.id) {
          current.current.token = session.access_token;
          return;
        }
        clear();
        rejected.current = null;
        const scope: Scope = {
          key: ++serial.current, token: session.access_token, cache: new QueryClient(),
          hasEmail: Boolean(user.email && user.email_confirmed_at),
          client: createSharedClient(user.id, () => scope.token, () => {
            if (!active || current.current !== scope) return;
            rejected.current = scope.token;
            clear();
            setProblem('Your session changed or expired. Sign in again to see shared groups.');
            setState({ provider, scope: null });
          }),
        };
        current.current = scope;
        setProblem('');
        setLinkError('');
        setState({ provider, scope });
      });
      unsubscribe = () => data.subscription.unsubscribe();
    }).catch(() => {
      if (active) setProblem('Couldn’t start shared sign-in.');
    });

    return () => { active = false; unsubscribe?.(); clear(); };
  }, [attempt]);

  useEffect(() => {
    // Preserve a friend referral across an auth redirect in this tab so it can be
    // accepted immediately after the new account finishes setting up.
    const friend = new URLSearchParams(location.hash.slice(1)).get('friend');
    if (friend && /^[A-Za-z0-9_-]{43}$/.test(friend)) {
      try { sessionStorage.setItem('splitdvide:friend-invite', friend); } catch { /* Storage can be disabled. */ }
    }
  }, []);

  async function logOut(everywhere = false) {
    // Clear private data synchronously, even if the provider is unavailable.
    if (!state || ending.current) return;
    ending.current = true;
    rejected.current = state.scope?.token ?? rejected.current;
    clear();
    setState({ ...state, scope: null });
    setSigningOut(true);
    setProblem('');
    try { await signOut(everywhere); }
    catch { setProblem('Shared data was cleared here, but sign-out didn’t finish. Retry sign-out.'); }
    finally { ending.current = false; setSigningOut(false); }
  }

  if (!state) return <div className="notice" role="status"><Logo/>{problem || 'Checking your session…'}
    {problem && <button className="primary" onClick={() => { setProblem(''); setAttempt(attempt + 1); }}>Retry</button>}
  </div>;
  if (state.scope?.hasEmail && recoveryId === state.scope.client.accountId) {
    return <main className="mx-auto max-w-md p-4 pt-12">
      <section className="panel grid gap-5 p-6">
        <Logo/><h1>Choose a new password</h1>
        <PasswordEditor key={state.scope.key} done={() => setRecoveryId(undefined)} cancel={() => void logOut()}/>
      </section>
    </main>;
  }
  if (state.scope) return <QueryClientProvider key={state.scope.key} client={state.scope.cache}>
    <Workspace shared={state.scope.client} provider={state.provider} logOut={logOut} hasEmail={state.scope.hasEmail}/>
  </QueryClientProvider>;
  return <main className="mx-auto grid min-h-dvh max-w-md content-center gap-3 p-4">
    {linkError && <p className="error mb-4" role="alert">{linkError}</p>}
    {problem && <p className="notice" role="status">{problem} <button className="text-action" onClick={() => void logOut()}>Sign out</button></p>}
    {signingOut ? <p role="status">Signing out…</p> : <SignIn onSignedIn={() => { /* Auth event opens a fresh workspace. */ }}/>}
  </main>;
}
