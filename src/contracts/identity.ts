/** Apply to a Supabase user, never to editable profile metadata or decoded JWT claims. */
export function hasVerifiedIdentity(user: {
  id: string;
  is_anonymous?: boolean;
  email?: string;
  email_confirmed_at?: string;
  phone?: string;
  phone_confirmed_at?: string;
} | null | undefined) {
  return Boolean(user?.id && !user.is_anonymous && (
    (user.email && user.email_confirmed_at) ||
    (process.env.NEXT_PUBLIC_AUTH_PHONE_ENABLED === 'true' && user.phone && user.phone_confirmed_at)
  ));
}
