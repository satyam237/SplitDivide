import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { LedgerError, type Account } from '../../contracts/shared';
import { hasVerifiedIdentity } from '../../contracts/identity';

function displayName(metadata: Record<string, unknown> | undefined): string {
  for (const value of [metadata?.display_name, metadata?.full_name, metadata?.name]) {
    if (typeof value !== 'string') continue;
    const normalized = value.normalize('NFKC').replace(/\s+/gu, ' ').replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
    // Treat profile metadata as untrusted text; never derive a label from the email.
    if (!/^[\p{L}\p{M}\p{N} .,'’·-]+$/u.test(normalized) || !/[\p{L}\p{N}]/u.test(normalized)) continue;
    return normalized.slice(0, 36).replace(/[\uD800-\uDBFF]$/, '').trimEnd();
  }
  return 'Member';
}

const claims = z.object({ sub: z.uuid(), session_id: z.uuid() });

/** Verify the exact bearer token with Auth, then check that its session has not been revoked. */
export async function currentAccount(token: string, active: (id: string, session: string) => Promise<boolean>): Promise<Account | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key?.startsWith('sb_publishable_')) return null;

  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: 'no-store', signal: AbortSignal.timeout(7000) }) },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error) {
    if (error.status && error.status >= 400 && error.status < 500 && error.status !== 429) return null;
    throw new LedgerError('unavailable');
  }
  const user = data?.user;
  if (!user || !hasVerifiedIdentity(user)) return null;
  // getUser(token) validates this same JWT at the provider. Never accept client-supplied decoded claims.
  let verified: z.infer<typeof claims>;
  try {
    verified = claims.parse(JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')));
  } catch { return null; }
  if (verified.sub !== user.id || !await active(user.id, verified.session_id)) return null;
  return { id: user.id, displayName: displayName(user.user_metadata) };
}

/** Delete the provider identity only after the caller has removed its private rows. */
export async function deleteAuthUser(id: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) throw new LedgerError('unavailable');
  try {
    const response = await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
      method: 'DELETE', headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(7000), cache: 'no-store',
    });
    if (!response.ok && response.status !== 404) throw new LedgerError('unavailable');
  } catch (error) {
    if (error instanceof LedgerError) throw error;
    throw new LedgerError('unavailable');
  }
}
