# Splitdvide

A mobile-first shared expense tracker. The default **local preview** keeps data in this browser on this origin and needs no credentials or Docker. Optional **shared mode** uses Supabase Auth, server-side PostgreSQL and private Supabase Broadcast. Email/password, password recovery and passwordless email are built in. Google and SMS sign-in appear only when configured. Neither mode moves money.

## Run

Use Node.js 22.13+ and pnpm 10.30.3. Run `pnpm install --frozen-lockfile` then `pnpm dev`. Open the URL printed by Next.js. Use the same host and port to revisit saved groups.

The first visit seeds three sample groups. Open **You** to change the display name or remove untouched samples. Adding a bill, payment or member makes a sample group permanent in this browser. Clearing site data deletes all changes and restores the samples on the next visit.

## Opt in to shared mode

Use a disposable Supabase project. Follow [identity setup](src/server/identity/README.md) and [database setup](db/README.md), then copy `.env.example` to the ignored `.env.local`, fill the values there and set `NEXT_PUBLIC_SHARED_MODE=true`. Restart dev or rebuild after changing configuration. Do not send secrets or OTPs in chat. Missing configuration leaves local preview enabled. Shared mode starts with an empty, account-scoped ledger; it never imports or overwrites the device preview. To revisit the local preview without editing `.env.local`, stop the dev server and restart with `NEXT_PUBLIC_SHARED_MODE=false pnpm dev` on the same origin.

## Try the first journey

1. Choose **New group**, enter **Goa** with **Rahul, Priya**, and create it.
2. Tap the center **+** on mobile or **Add expense** on desktop. Record a ₹3,000 hotel bill, paid by you and split equally.
3. Reload. Under **Balances**, you should be owed ₹2,000; the other two members each owe ₹1,000. Record a partial payment and verify group spending stays ₹3,000.
4. The separate **Goa getaway** sample starts after step 3 in the [planned acceptance test](plan.md). Use it to try a ₹200 repayment.

## Share a group with friends

In shared mode, **Social → Friends** is your DM inbox. Tap a conversation to chat; tap a friend’s avatar or name in the chat header to see their profile and common groups. Send a link from **Invite a friend** (at the top when you have no friends, or below your conversations otherwise). Once the other person accepts, either of you can select the other under **New group → Friends & directory**. Group admins can also use **Members → Add member** and choose a friend. Selected friends see the group and its full history without a second invite; typed names remain invite-only.

Set an optional one-line description and username in **You → Edit profile**. Public profiles show only your name, visible username, description and common groups; contact fields stay account-only.

## Record a missed payment

Open **Balances → Record earlier payment** or open the original expense and choose **Mark paid**. Select the expense that came **after** the payment, check who paid whom, and enter the date and amount. The app uses the balance before that expense, even for two splits on the same day. The preview shows how the payment changes your current balance.

For example, if you owed Rahul ₹20 and a later split put him ₹120 in debt to you, the net is ₹100. Recording the ₹20 you already sent him brings the amount he owes you to ₹120. The payment stays separate from both bills, can be partial, and can be voided by its recorder.

## Round expense shares

In **Add expense → Split between → Rounding**, choose **No rounding**, **Round up** or **Round down**. The group creator can open **Group settings → Round new expenses** to set the default for everyone. Each new bill can override it. Changing the default leaves existing bills alone.

Rounding applies independently to every share, including the payer’s if they’re in the split. For example, on ₹100 split three ways, rounding up makes each share ₹34 and rounding down makes each share ₹33. The actual bill and payments stay unchanged. The difference (+₹2 or −₹1 in this example) is shown separately as an adjustment to the first payer’s balance, not to their share.

## Settle through the leader

Groups start with direct payments. The group creator can open **Balances → Settle through me**, review the proposed transfers, then confirm. Members with a negative balance pay the creator, who pays each member with a positive balance. A leader whose own net is zero can still have payments to collect and distribute.

Only record payments you actually made or received. Partial payments, voids and new bills immediately change the outstanding amounts. **Switch to direct** keeps all prior payments; neither route moves money. The app shows the creator's total contribution or credit separately from the amount still passing through them.

## Personal tracking

Open **Personal → Add record** and choose **I spent**, **I lent** or **I owe**. Expenses count toward all-time spending and don’t require a person or a due date. Loans and debts require a person, can have a due date, and count toward **To collect** or **To pay** until settled. You can reopen settled records, edit amounts and categories, add tags or delete a record.

Personal records belong to the signed-in account in shared mode and to this browser in local preview. They never change group balances. Shared mode requires the [personal records migration](db/README.md). Account settings stay behind the profile icon in the header or sidebar.

## Receipts and bills

When adding or editing an expense, attach up to three receipts (JPG, PNG, WebP, GIF or PDF, 5 MB each) with **Receipt or bill → Add photo or PDF**. Receipts stay with that expense, can be previewed or downloaded from its details by every group member, and are trimmed from the history if removed on edit. Files are sniffed from their bytes, never trusted from the name or declared type. Local preview keeps files in this browser's IndexedDB; shared mode stores them in the private database behind the authenticated attachment route. Shared mode requires the [expense attachments migration](db/README.md); until it is applied the picker is hidden and group expenses keep working.

## Verify

- `pnpm lint`, `pnpm typecheck`, `pnpm test` — lint, strict TypeScript, and Vitest money/contract checks.
- `pnpm build` — production Next.js build.
- `pnpm exec playwright install chromium` once, then `pnpm test:e2e` after `pnpm build`. The suite disables shared mode and database access on loopback port 3109, including when `.env.local` enables hosted mode. Set `E2E_PORT` for parallel runs.
- `pnpm exec playwright test --config playwright.shared.config.ts` builds shared mode with synthetic settings and tests isolated browser sessions, real ledger SQL in PGlite, and simulated Auth/Realtime. It uses a separate `.next-shared` build directory. Neither Playwright suite restarts the dev server on port 3000.
- For the live beta gate, use two distinct test accounts, a second browser profile/device for one account, and an outsider. Follow [the Goa acceptance story](plan.md#end-to-end-acceptance-test-the-goa-trip). Check first login, reload and token refresh; issue, replace, revoke and claim invites; verify cross-device bills and repayments without reload, outsider denial, and reconnection after a disconnect. Measure commit-to-visible delay in this environment. The offline suite does not prove hosted OTP delivery, Supabase channel authorization or replication latency.

## Operations

See [docs/operations.md](docs/operations.md) for the production topology, backup/restore drill, Vercel rollback procedure, monitoring notes, and secret rotation checklist. Rate limits are enforced durably in PostgreSQL for ledger writes, invites, uploads, chat, schedules, and friend referrals.

## Development boundaries

All amounts are integer paise. `src/contracts/ledger.ts` defines commands, snapshot types and the client API. `src/domain/` applies validated commands, allocations and settlements. `src/client/preview.ts` persists versioned local snapshots, not production data. `src/contracts/shared.ts` defines the server store boundary; the routes derive `Account` only from a verified provider session, never from request JSON. See [plan.md](plan.md) for the rollout and worktree ownership.
