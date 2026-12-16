export function isIdentityConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL &&
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_'));
}

async function browserAuth() {
  // Do not construct the auth client during rendering or load it in the local preview.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key?.startsWith('sb_publishable_')) throw new Error('Shared sign-in is unavailable.');
  const { createBrowserClient } = await import('@supabase/ssr');
  return createBrowserClient(url, key, { auth: { detectSessionInUrl: false } }).auth;
}

export async function requestCode(email: string): Promise<'sent' | 'limited' | 'failed'> {
  try {
    const auth = await browserAuth();
    const { error } = await auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
    if (error?.status === 429) return 'limited';
    return error ? 'failed' : 'sent';
  } catch {
    return 'failed';
  }
}

export async function verifyCode(email: string, token: string): Promise<boolean> {
  try {
    const auth = await browserAuth();
    const { data, error } = await auth.verifyOtp({ email, token, type: 'email' });
    return !error && Boolean(data?.session?.access_token && data?.user?.id &&
      data.user.email_confirmed_at && !data.user.is_anonymous);
  } catch {
    return false;
  }
}

/** End this browser session. The caller clears shared caches and refreshes the server view. */
export async function signOut(): Promise<void> {
  try {
    const auth = await browserAuth();
    const { error } = await auth.signOut({ scope: 'local' });
    if (!error) return;
  } catch {
    // Never pass through private provider/session errors.
  }
  throw new Error('Could not sign out. Please try again.');
}
