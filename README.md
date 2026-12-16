# Splitdvide

A mobile-first shared expense tracker. The initial build is a **local preview**: data stays in this browser on this origin. It has no shared accounts, server sync or money transfers. Use test data only. No external services, keys or Docker required.

## Run

Use Node.js 22.13+ and pnpm 10.30.3. Run `pnpm install --frozen-lockfile` then `pnpm dev`. Open the URL printed by Next.js. Use the same host and port to revisit saved groups.

The first visit seeds three sample groups. Open **You** to change the display name or remove untouched samples. Adding a bill, payment or member makes a sample group permanent in this browser. Clearing site data deletes all changes and restores the samples on the next visit.

## Try the first journey

1. Choose **New group**, enter **Goa** with **Rahul, Priya**, and create it.
2. Tap the center **+** on mobile or **Add expense** on desktop. Record a ₹3,000 hotel bill, paid by you and split equally.
3. Reload. Under **Balances**, you should be owed ₹2,000; the other two members each owe ₹1,000. Record a partial payment and verify group spending stays ₹3,000.
4. The separate **Goa getaway** sample starts after step 3 in the [planned acceptance test](plan.md). Use it to try a ₹200 repayment.

## Verify

- `pnpm lint`, `pnpm typecheck`, `pnpm test` — lint, strict TypeScript, and Vitest money/contract checks.
- `pnpm build` — production Next.js build.
- `pnpm exec playwright install chromium` once, then `pnpm test:e2e` after building. Playwright starts the production build on loopback port 3109; set `E2E_PORT` for parallel worktrees. Tests use isolated browser contexts.

## Development boundaries

All amounts are integer paise. `src/contracts/ledger.ts` defines commands, snapshot types and the client API. `src/domain/` applies validated commands, allocations and settlements. `src/client/preview.ts` persists versioned local snapshots, not production data. `src/contracts/shared.ts` defines the next server boundary; `Account` must never be accepted from the request body. See [plan.md](plan.md) for the rollout and worktree ownership.
