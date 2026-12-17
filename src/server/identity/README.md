# Optional shared identity setup

Use the ignored `.env.local` and the disposable project settings from `.env.example`. Use an `sb_publishable_…` key, never a service-role or secret key. Restart dev or rebuild after changing public values. Leave the feature off until the database migrations and Auth/Realtime settings are ready.

1. Enable Email sign-in and email confirmation. Disable anonymous sign-in. Set the allowed redirect URLs to the exact origins you use (for development: `http://127.0.0.1:3000/` and `http://localhost:3000/`). Avoid wildcards. Add the production origin only when it is ready.
2. Match `NEXT_PUBLIC_AUTH_EMAIL_MODE` to the **Magic Link** and **Confirm signup** email templates:
   - `link`: keep the default `{{ .ConfirmationURL }}` templates. Open the newest email link in the browser profile where the request started. The app exchanges the one-time code using PKCE and removes it from the URL. Reopen any group invite after signing in if needed.
   - `code`: include `{{ .Token }}` in both email templates. The form accepts 6–10 numeric digits. Keep provider expiry and rate limits enabled; the UI’s 60-second delay is not a security control.

   Supabase’s default email service is for development and limits recipients to team addresses. Configure custom SMTP before inviting ordinary users or customizing templates on the free tier. Never grant dashboard membership as a workaround.
3. Configure the private SQL store and Realtime authorization per [database setup](../../../db/README.md). Use the same Supabase project for Auth, Realtime and the database. Never pass passwords, keys or OTPs in chat.

## Sign-in options

- **Email and password:** Sign up with an email and password, then confirm the email before accessing shared data. Existing verified users can sign in by link or code and choose **Profile → Set or change password**. **Forgot password?** uses the **Reset password** email template. Keep its default `{{ .ConfirmationURL }}` link even in email-code mode and open it in the same browser. New passwords must have at least eight characters in the app. Enforce a matching or stricter minimum in the Supabase Email provider settings as well.
- **Google:** Create a Web application in [Google Auth Platform](https://console.cloud.google.com/auth/clients). Configure the consent screen, audience and test users. Use the Supabase callback shown under **Authentication → Providers → Google** as the authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`. Enter the client ID and secret only in the Supabase dashboard and enable Google. Reload the sign-in screen; the app discovers enabled providers from the public Auth settings. The Google callback is distinct from the app return URLs allowlisted in Supabase. Use the same verified email as your existing account so Supabase can link the identities. Reopen the original group invite after returning if needed; it is never sent to Google.
- **Phone OTP (off by default):** Sending SMS is a separate provider expense. Set up a supported SMS provider, regional messaging compliance, rate limits and spending controls before enabling Phone in Supabase. Require phone confirmation and leave auto-confirmation off. Only then set `NEXT_PUBLIC_AUTH_PHONE_ENABLED=true` and restart or rebuild. The browser checks both provider availability and this flag. A new phone-only identity has its own ledger; never merge accounts based on a name or phone number. Do not enable phone OTP for an existing email account expecting automatic linking.

## Session security

The browser owns authentication and session refresh. It presents its current access token to the same-origin API in an Authorization header; cookies do not authenticate these routes. The server verifies the exact token with Supabase Auth and uses its verified `session_id` and account to check session liveness in PostgreSQL. No SSR or proxy refresh is needed; no private data is server-rendered. Each browser workspace has a dedicated TanStack cache. Session replacement, expiry and sign-out discard the associated cache, drafts and Realtime subscription without touching device preview data.

Offline checks: `pnpm exec vitest run src/server/identity src/features/identity src/server/sync`. Playwright can exercise the auth/client flow with a simulated provider; actual OTP delivery, hosted Auth session expiration and real cross-device socket behavior are separate verification steps.

References: [Passwords](https://supabase.com/docs/guides/auth/passwords), [Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [Phone OTP](https://supabase.com/docs/guides/auth/phone-login), [Identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking), [Email OTP](https://supabase.com/docs/guides/auth/auth-email-passwordless), [Auth sessions](https://supabase.com/docs/guides/auth/sessions), [Realtime authorization](https://supabase.com/docs/guides/realtime/authorization).
