import { hasVerifiedIdentity } from '../../contracts/identity';

export function isIdentityConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'));
}

export async function browserClient() {
  // Do not construct the auth client during rendering or load it in the local preview.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key?.startsWith('sb_publishable_')) throw new Error('Shared sign-in is unavailable.');
  const { createBrowserClient } = await import('@supabase/ssr');
  return createBrowserClient(url, key, { auth: { detectSessionInUrl: false } });
}

export function usesEmailLinks() {
  return process.env.NEXT_PUBLIC_AUTH_EMAIL_MODE === 'link';
}

/** Public Supabase Auth settings only. Never ship the Google secret or SMS credentials. */
export async function availableProviders(signal: AbortSignal) {
  const disabled = { google: false, phone: false };
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!key || !isIdentityConfigured()) return disabled;
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
      headers: { apikey: key }, credentials: 'omit', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) return disabled;
    const settings = await response.json();
    return {
      google: settings.external?.google === true,
      phone: process.env.NEXT_PUBLIC_AUTH_PHONE_ENABLED === 'true' &&
        settings.external?.phone === true && settings.phone_autoconfirm === false,
    };
  } catch { return disabled; }
}

const callbackUrl = () => window.location.origin + '/';

/** Google, password recovery and email confirmations all return via PKCE. */
export async function finishAuthRedirect(client: Awaited<ReturnType<typeof browserClient>>) {
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code');
  const flowId = url.searchParams.get('sb_flow_id');
  const fragment = new URLSearchParams(url.hash.slice(1));
  const failure = url.searchParams.get('error') ?? fragment.get('error');
  const failed = failure !== null;
  if (!code && !failed) return;
  for (const key of ['code', 'sb_flow_id', 'error', 'error_code', 'error_description']) url.searchParams.delete(key);
  if (fragment.has('error')) url.hash = '';
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  if (failure === 'access_denied') {
    return { error: 'Sign-in was cancelled or denied. Try again or use email.' };
  }
  if (code && !failed) {
    try {
      const { data, error } = flowId
        ? await client.auth.exchangeCodeForSession(code, { flowId })
        : await client.auth.exchangeCodeForSession(code);
      if (!error && data.session && hasVerifiedIdentity(data.user)) {
        // The SDK derives this from the stored PKCE verifier, not a query parameter.
        return 'redirectType' in data && data.redirectType === 'recovery' ? { recoveryId: data.user.id } : undefined;
      }
    } catch {
      // Never echo the URL, code or provider response.
    }
  }
  return { error: 'Couldn’t finish sign-in. Try again or request a new link in this browser.' };
}

export async function startGoogle() {
  try {
    const { auth } = await browserClient();
    const { data, error } = await auth.signInWithOAuth({
      provider: 'google',
      // Let users choose the right account for their groups, even on a shared device.
      options: { redirectTo: callbackUrl(), queryParams: { prompt: 'select_account' } },
    });
    return !error && Boolean(data.url);
  } catch { return false; }
}

export type EmailAction = 'login' | 'signup' | 'reset' | 'email';
export type Result = 'signed-in' | 'sent' | 'limited' | 'failed' | 'weak';

function failure(error: { status?: number; code?: string }): Result {
  if (error.status === 429) return 'limited';
  return error.code === 'weak_password' ? 'weak' : 'failed';
}

export async function authenticateEmail(action: EmailAction, email: string, password: string): Promise<Result> {
  if (action === 'email') return requestCode(email);
  try {
    const { auth } = await browserClient();
    if (action === 'reset') {
      const { error } = await auth.resetPasswordForEmail(email, { redirectTo: callbackUrl() });
      return error ? failure(error) : 'sent';
    }
    const { data, error } = action === 'signup'
      ? await auth.signUp({ email, password, options: { emailRedirectTo: callbackUrl() } })
      : await auth.signInWithPassword({ email, password });
    if (error) return failure(error);
    if (action === 'signup' && !data.session) return 'sent';
    return data.session?.access_token && hasVerifiedIdentity(data.user) ? 'signed-in' : 'failed';
  } catch { return 'failed'; }
}

export async function savePassword(password: string) {
  try {
    const { auth } = await browserClient();
    const { data, error } = await auth.updateUser({ password });
    return !error && hasVerifiedIdentity(data.user);
  } catch { return false; }
}

export const internationalPhone = /^\+[1-9]\d{6,14}$/;
const canText = (phone: string) => process.env.NEXT_PUBLIC_AUTH_PHONE_ENABLED === 'true' && internationalPhone.test(phone);

export async function requestCode(destination: string, sms = false): Promise<Result> {
  if (sms && !canText(destination)) return 'failed';
  try {
    const { auth } = await browserClient();
    const { error } = await auth.signInWithOtp(sms
      ? { phone: destination, options: { channel: 'sms', shouldCreateUser: true } }
      : { email: destination, options: {
        shouldCreateUser: true,
        ...(usesEmailLinks() && { emailRedirectTo: callbackUrl() }),
      } });
    return error ? failure(error) : 'sent';
  } catch { return 'failed'; }
}

export async function verifyCode(destination: string, token: string, sms = false) {
  if (sms && !canText(destination)) return false;
  try {
    const { auth } = await browserClient();
    const { data, error } = await auth.verifyOtp(sms
      ? { phone: destination, token, type: 'sms' }
      : { email: destination, token, type: 'email' });
    return !error && Boolean(data.session?.access_token && hasVerifiedIdentity(data.user));
  } catch { return false; }
}

/** End this browser session, or every signed-in session for this account. */
export async function signOut(everywhere = false): Promise<void> {
  try {
    const { auth } = await browserClient();
    const { error } = await auth.signOut({ scope: everywhere ? 'global' : 'local' });
    if (!error) return;
  } catch {
    // Never pass through private provider/session errors.
  }
  throw new Error('Could not sign out. Please try again.');
}
