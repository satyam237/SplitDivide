# Splitdvide

A mobile-first shared expense tracker. By default it is a **local preview**: data stays in this browser on this origin. Use test data only. No external services, keys or Docker required. With the shared ledger enabled, invited members use separate accounts and see expense corrections without reloading.

## Run

Use Node.js 22.13+ and pnpm 10.30.3. Run `pnpm install --frozen-lockfile` then `pnpm dev`. Open the URL printed by Next.js. Use the same host and port to revisit saved groups.

The first visit seeds three sample groups. Open **You** to change the display name or remove untouched samples. Adding a bill, payment or member makes a sample group permanent in this browser. Clearing site data deletes all changes and restores the samples on the next visit.

## Try the first journey

1. Choose **New group**, enter **Goa** with **Rahul, Priya**, and create it.
2. Tap the center **+** on mobile or **Add expense** on desktop. Record a ₹3,000 hotel bill, paid by you and split equally.
3. Reload. Under **Balances**, you should be owed ₹2,000; the other two members each owe ₹1,000. Record a partial payment and verify group spending stays ₹3,000.
4. The separate **Goa getaway** sample starts after step 3 in the [planned acceptance test](plan.md). Use it to try a ₹200 repayment.

## Shared groups and expense edits

- Set `NEXT_PUBLIC_SHARED_LEDGER=true` at build time along with the Supabase and `DATABASE_URL` settings in [.env.example](.env.example). Apply [db/001_shared_ledger.sql](db/001_shared_ledger.sql) and follow [db/README.md](db/README.md) for server-only database access. There is no account or group data in the database by default.
- Each person signs in with the email code, or creates a group. A group owner adds members in **Members**, chooses **Invite**, and sends the one-time code privately. The other person signs in, opens **You**, and uses **Join group** with that code. Invitations reveal the group’s existing history.
- Only the bill creator sees **Edit expense** in the bill’s detail sheet. They can change the amount, payer, split, people, category, or date. The original bill is updated, not duplicated, and existing shares and balances refresh. Recorded payments are not deleted or reallocated; an edit can therefore reopen a settled balance.
- Every affected payer, payee, and participant gets an in-app expense update showing who edited the bill, the amount and share changes, and their before/after group balance. Updates remain in **Activity**. The local preview shows these updates in the current browser and other open tabs; the shared mode sends them to invited members in real time and polls as a fallback.
- **You → Sign out** ends the shared browser session. The local preview remains available when the shared flag is off. This feature is in-app notification only: it does not send email or push notifications.

## Social: groups, friends and private chat

- **Social** replaces the old Groups destination. Its two tabs are **Groups** (your shared expense groups) and **Friends** (people you share a group with). Opening a friend shows the groups you have in common, their public profile and a private chat.
- **Profile visibility:** each account has a display name, username, email address and phone number, each with its own public/private switch. Open **You → Account details & privacy** to set them and preview what friends see. Friends only ever see values marked public; hidden values are not rendered.
- **Encrypted friend chat:** messages are encrypted in the browser with AES-256-GCM using a key derived per conversation with ECDH (P-256) and HKDF-SHA-256. Only authenticated ciphertext envelopes are persisted (`splitdvide:chats:1`); plaintext stays in memory. The local preview stores your private key in this browser and simulates each friend's public key on this device. True cross-device encrypted chat needs the shared backend to exchange public keys between accounts.

## Verify

- `pnpm lint`, `pnpm typecheck`, `pnpm test` — lint, strict TypeScript, and Vitest money/contract checks.
- `pnpm build` — production Next.js build.
- `pnpm exec playwright install chromium` once, then `pnpm test:e2e` after building. Playwright starts the production build on loopback port 3109; set `E2E_PORT` for parallel worktrees. Tests use isolated browser contexts.

## Development boundaries

All amounts are integer paise. `src/contracts/ledger.ts` defines commands, snapshot types and the client API. `src/domain/` applies validated commands, allocations and settlements. `src/client/preview.ts` persists versioned local snapshots, not production data. `src/contracts/shared.ts` defines the server boundary; `Account` must never be accepted from the request body. Shared ledger API routes live in `src/app/api/ledger/`. See [plan.md](plan.md) for the rollout and worktree ownership.
