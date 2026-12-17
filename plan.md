# Splitdvide — mobile-first shared expenses

**Status:** Proposed build plan · **First release:** private web beta · **Start here:** §6, task F0

Help a group answer three questions from a phone: **What did we spend? Who owes what? How do we settle up?** A friend should be able to put dinner on the group’s tab before leaving the restaurant, even if nobody else has signed up yet.

## 1. What we’re building first

Start with a trip shared by three friends. It exercises invitations, different payers, uneven participation and a clear end point: everyone settles up. Test the same model with roommates before adding recurring bills.

**Proposed defaults to confirm before F0**

- [ ] Use **Splitdvide** as the working name. Ship a responsive website first, not separate native apps.
- [ ] Start with English and INR examples. One currency per group, locked after its first expense. No exchange rates or cross-group debt cancellation.
- [ ] Require sign-in to save a group. Let the organizer add names immediately and invite people to claim their own member slot later. Joining grants access to the group’s history; explain this before sharing and accepting.
- [ ] Record payments made elsewhere. The app does not move money, verify bank transfers or mark anyone paid just for opening a payment app.
- [ ] Use the proposed stack in §5 unless hosting, cost or team preferences dictate otherwise. These are decisions to make, not existing dependencies.

### End-to-end acceptance test: the Goa trip

Use this exact story for design fixtures, automated tests and the first live demo. Run it with distinct browser sessions, not just a mock dashboard.

1. Satyam creates **Goa**, adds Rahul and Priya by name, and records a ₹3,000 hotel bill he paid, split equally. Satyam is owed ₹2,000; Rahul and Priya owe ₹1,000 each.
2. Rahul claims his slot from an invite. He sees the hotel bill and his existing ₹1,000 share, not a second Rahul. He records ₹1,500 for food. Satyam records ₹1,500 for transport paid by Priya. Both bills include everyone.
3. The group spent **₹6,000**. Each person’s share is **₹2,000**. Rahul and Priya each owe Satyam **₹500**. Tapping any balance explains exactly how it was calculated.
4. Rahul records paying Satyam ₹200. A lost response and retry must leave **₹300** outstanding for Rahul, **₹500** for Priya and **₹800** due to Satyam. Spending is still ₹6,000.
5. Record the remaining ₹300 and ₹500. Everyone sees **All settled** after refresh, with the full history intact. An unrelated account cannot open the group or read its activity.

### Release boundaries

**P0 — private beta.** Private live updates across devices for every signed-in member are required. Sign in, create a group, add or invite members, record a single-payer expense for any subset, split equally or by exact amounts, edit/void with history, view balances and suggested payments, record partial/full repayments, and see recent activity. Include repeat-last-expense and a duplicate warning. No daily entry cap.

**P1 — after the core loop works.** Optional settlement through the group leader (see §3), percentage and share splits, multiple payers, two-person shortcuts, search and filters, CSV export, recurring drafts, opt-in reminders and installable web app support. Prioritize using beta observations, not feature count.

**P2 — separate experiments.** Receipt scanning and item assignment, natural-language drafts, UPI handoff, multi-currency trips and offline write sync. Each needs its own privacy, failure and reconciliation design. No autonomous financial entries.

## 2. A phone-first experience

### Navigation and screen responsibilities

Use four labeled bottom destinations: **Home · Groups · Activity · You**. Put a prominent **+ Expense** action within thumb reach on Home and group pages. It opens a task, not a fifth destination. Keep system Back, deep links and scroll restoration working.

- **Home:** Show “You owe” and “You’re owed” separately, grouped by currency. Never hide a debt in another group’s credit. Lead with the next useful action: create a group, continue a recent group, or review a repayment. Show a short recent list below.
- **Groups → Group:** A compact header shows total spending and *your* position. Switch between Expenses, Balances and Members. Tapping an expense shows payer, participants, exact shares and change history. A member’s balance opens a line-by-line explanation.
- **+ Expense:** Open a full-height form on small screens. Focus a decimal amount field, then description. Display editable defaults in one sentence: “Paid by you · Split equally with all 3.” From a group, preselect it; from Home, make the group choice obvious. Put date and split details behind disclosure. Show the exact remainder and a sticky, keyboard-safe **Save ₹…** button.
- **Settle up:** From Balances, show “Rahul pays Satyam ₹500” with an explanation. Let either party record a smaller amount. Review direction, amount and remaining balance before confirming **Record payment**. Never imply that the app sent funds.
- **Activity:** Group changes by day, identify the actor and link back to the relevant record. Distinguish a correction from another charge. **You:** profile, preferences and sign-out.

### Visual and interaction rules

- Aim for a calm, personal receipt: warm neutral canvas, dark ink, one saturated accent for actions, tabular numerals and subtle dividers instead of stacked dashboard cards. Give groups recognizable initials or artwork. Use text and icons alongside color for owed, owing and settled.
- **320–767 px:** one column, bottom navigation, full-screen forms, short selection sheets. **768–1023 px:** centered content and optional list/detail panes. **1024 px+:** navigation rail, group list and focused detail pane. Keep the same routes, labels and domain behavior at every width.
- Use 16 px or larger form text, at least 44 × 44 CSS px touch targets, visible focus, accessible labels, 4.5:1 normal-text contrast and reduced-motion support. Respect safe areas, zoom and the on-screen keyboard. No hover-only actions or swipe-only deletes.
- Design these states with every screen: first use, loading, populated, settled, saving, failed/retry, stale/offline and access lost. Example: “Couldn’t save. Your draft is still here.” Never replace a failed balance query with ₹0.

**Design checkpoint:** Test a clickable 390 px flow before polishing every page. Can someone add dinner, explain why they owe ₹500, then record ₹200 without instructions? If not, revise the wording and hierarchy first.

## 3. Money and trust rules — shared by every agent

The ledger is the source of truth. UI screens, exports and jobs must not invent alternate balance calculations.

- **Amounts:** Parse decimal text into integer minor units using the group currency’s precision. ₹10.01 is 1,001 paise. Reject invalid precision, nonpositive totals, unsafe ranges, duplicate members and foreign-group IDs. Never calculate money with floating-point fractions.
- **Splits:** The payer need not participate. Equal splits distribute leftover minor units in stable member-ID order and show the actual rounded shares before save. ₹100 ÷ 3 must yield ₹33.34, ₹33.33, ₹33.33 regardless of display order. Exact shares must not exceed the total; a shortfall is added to the payer's own share. Persist the allocation, not just the split rule; new members never change past bills.
- **Balances:** For each member, **net = expenses paid − allocated shares + repayments sent − repayments received**. Positive means owed money. Negative means owes money. The sum of all positions in a group must be zero after every committed change. Repayments never count as spending.
- **Suggestions:** Within one group, match the largest debtor to the largest creditor, transfer the smaller outstanding amount, repeat, breaking ties by member ID. This gives a predictable short list, not a guaranteed minimum. Explain that the proposed recipient may differ from the original payer. Suggestions do not alter the ledger.
- **Payments:** Require distinct parties, a signed-in party as recorder and an amount no larger than either outstanding position. Recheck under a transaction lock. If balances changed, show a fresh proposal instead of silently changing the amount. Correct mistakes by voiding with a visible reason, not erasing history.
- **Permissions:** Active members can read the group and add expenses. Only the expense creator can revise/void it; only the payment recorder can void that payment. Owners manage members and invitations. Keep historical member IDs intact. Prevent removal with a nonzero balance. Explain when a correction reopens a settled balance.
- **Invitations:** Use an expiring, revocable, single-use token bound to a specific unclaimed member. Store only its hash. Require sign-in and explicit confirmation; consume and bind atomically. Never merge people by display name. Reject a second claimant or a second slot for the same account in the group.

### P1 · Settle through the leader

Implemented and tested locally (including simulated multi-account sync). Live hosted route validation remains a beta check.

- [x] Let **only the group creator/authorized leader** switch between the default direct suggestions and **Settle through me**. Show everyone the selected route and the exact person, direction and amount of each outstanding payment. Require confirmation; no automatic transfers or synthetic payments.
- [x] Calculate each member’s net from actual expenses, allocated shares and already-recorded payments using the same §3 formula. Each non-leader with a negative net pays its absolute value to the leader. The leader pays each non-leader with a positive net that amount. Skip zero balances. **Incoming minus outgoing must equal the leader’s own net**, including when the leader owes money or is already even. Never bill anyone twice.
- [x] Show the leader amounts to collect, amounts to distribute, their own contribution or credit, and progress by person. Show each other member their own action. Allow partial receipts and payouts, and recompute after payments, corrections or new bills. Preserve history if the route changes. Only mark the group settled when every net is zero.
- [ ] Treat “round off” as netting to one balance per member. Keep exact paise by default. Whole-rupee rounding would need a separate explicit remainder rule; do not silently discard or shift anyone’s share.
- [x] Implement route-aware server validation: the direct-payment cap on the leader’s own net **does not** work for pass-through funds. Cap each transfer at the non-leader’s outstanding amount, require the chosen leader at the other end, check membership and revision, and reject duplicates, stale proposals or reversed direction. Sync the confirmed route and all payments to everyone.
- [x] Acceptance: ₹3,000 equally shared by four. The leader paid ₹1,000, Rahul ₹0, Priya ₹1,500 and Dev ₹500. Rahul pays the leader ₹750 and Dev pays ₹250. The leader pays Priya ₹750 and retains their own ₹250 credit. Spending stays ₹3,000. Also test a zero-net leader, a debtor leader, unequal shares, odd paise, prior direct payments and partial payouts.

## 4. Fast, asynchronous and smart

### What happens when someone taps Save

1. Validate locally, generate a unique operation ID and show a **Saving…** row immediately. Prevent repeat taps. Keep confirmed balances distinct from pending changes; don’t show a payment as settled before acknowledgement.
2. The server verifies identity, group access and the payload, then commits the record, allocations, revision, activity event and operation result in **one transaction**. Replaying the same operation returns the original result; different content with the same ID is rejected.
3. **P0: private real-time sync.** After commit, notify every linked member’s signed-in devices using Supabase private Broadcast. A notification contains no bill information; it triggers an authorized read for Home, Groups, Balances and Activity. Catch up on subscription, focus and reconnect. Use 15-second foreground polling only as a recovery fallback when live delivery or refresh fails. Target under one second from commit to visible update on healthy connections; measure rather than assume it.
4. On timeout, keep the draft and retry with the **same** operation ID. On validation failure, restore editable fields. On an edit-version conflict, show the latest version alongside the draft. On access loss, clear private cached data. In beta, offline means draft-only, clearly labeled **Not saved**; no invisible background submissions.

### Useful automation, in order

- **P0 · Repeat:** Copy description, payer and participants into a new editable draft dated today. Flag missing members; never save automatically.
- **P0 · Possible duplicate:** Compare group, payer, amount, normalized description and expense date. Show the existing entry with **View** / **Save anyway**. A legitimate second coffee is allowed. This is separate from retry protection.
- **P1 · Recurring bills:** A scheduled job creates one reviewable rent or subscription draft per rule and local due date. Handle month-end, time zone changes and missed runs. Pause if a participant leaves. Let users skip, edit or stop a rule.
- **P1 · Reminders:** Opt-in only, with quiet hours, per-recipient cooldowns and a fresh balance check before delivery. Cancel if settled. Run notifications after commit; retries must not produce duplicate reminders or block expense entry.
- **P2 · Assisted entry:** Parse a receipt or “Rahul paid ₹900 for lunch, split with Priya” into a preview. Highlight uncertain names and totals. Require confirmation and define receipt retention before accepting uploads.

## 5. Proposed technical foundation

Keep one TypeScript application and one transactional database. The first release needs neither microservices nor a separate mobile codebase.

- **Web:** Next.js App Router, React, TypeScript, Tailwind CSS and accessible headless primitives. Use TanStack Query for remote data, pending mutations and invalidation; local form state for drafts. One set of semantic design tokens and shared controls.
- **Server:** Same-origin route handlers, Zod request/response contracts and a pure TypeScript money module shared by preview and server validation. Server results are authoritative. Keep database access out of feature components.
- **Persistence and identity:** Managed PostgreSQL and email one-time-code sign-in; Supabase is a candidate for both. Verify provider docs and costs at F0. Use server-only access to private ledger tables with least privilege, explicit group authorization for every operation and row-level policies on any exposed data. No privileged keys in the browser.
- **Tooling:** pnpm with one lockfile, Vitest for money and contracts, database integration tests against a disposable local instance, Playwright for multi-user journeys and accessibility checks. Use synthetic data in previews; keep production isolated.

### Shared contract to freeze at F0

Define these in `src/contracts/` before parallel implementation. Publish typed fixtures and a fake client with the same interface as the real one, including errors and delays. Feature agents consume the client, not mock-specific imports.

- **Identity:** account, group, stable member slot with optional account link, role, invite state. A member ID, not a login or name, owns each share.
- **Ledger:** expense ID, group ID, description, local expense date, currency, total in minor units, payer ID, split method, allocated shares, creator, version and void status. Payment includes sender, receiver, amount and date. Preserve revisions, actor and server timestamp.
- **Reads:** viewer, group summaries, group members, paginated expenses, expense detail, positions and suggested payments, paginated activity. Scope caches by viewer and group; clear them at sign-out.
- **Writes:** create group, add/deactivate member, issue/claim/revoke invite, create/revise/void expense, record/void payment. Include operation ID on every write and expected version on revisions. Return canonical data and group revision. Define validation, forbidden, unavailable, stale version, duplicate warning and retryable failure states.
- **Fixtures:** empty account, Goa after each step in §1, uneven split, long names, very large amounts, expired invite, offline, slow save, denied access and concurrent edit. Make IDs and dates deterministic.

## 6. Parallel build plan

**F0 is the only prerequisite for independent feature work.** The integration lead owns it. Do not dispatch several agents to scaffold competing apps. Paths below are proposed ownership boundaries, not files that already exist.

### F0 · Integration lead — one foundation PR

- [ ] Confirm §1 defaults. Scaffold the app, pin dependencies and define local setup, environment template, CI, test commands and a seeded preview.
- [ ] Own `src/app/`, `src/contracts/`, `src/client/`, `src/fixtures/`, root config, lockfile and CI. Register route placeholders, navigation slots, feature exports, common component interfaces and the real/fake client switch.
- [ ] Publish the money interface, token names, read/write contracts, permitted roles, Goa fixtures and loading/error variants. Include minimal replaceable stubs for A and C so D and E can run independently. Add one contract test and a 390 px smoke test. Document how to run them.
- [ ] Merge a green baseline and share its commit ID. Each agent starts from that commit in its own branch/worktree with a separate test database or isolated fixtures.

### Wave 1 · Build the first working loop in parallel

Run these assignments concurrently after F0. Each owner writes tests beside their code. With fewer agents, prioritize A, B and C, then D and E; give F the fixtures immediately.

- [ ] **A · Money — `src/domain/money/`.** Implement parsing, allocation, net positions and payment suggestions. Exit: Goa and rounding fixtures pass, randomized totals conserve every minor unit, and shuffled input yields the same result.
- [ ] **B · Data and access — `src/server/`, `db/`.** Own migrations, auth/session checks, group membership, invitations, transactions, idempotency and ledger reads/writes. Start with group access and equal-split creation; import A’s module for the real calculation. Exit: two users can share a group, an outsider cannot, and concurrent retries commit once.
- [ ] **C · Design and shell — `src/ui/`, `src/styles/`.** Deliver shared amount display/input, member picker, buttons, sheets, feedback states, navigation and responsive shell. Exit: lead can mount the shell with keyboard, focus and safe-area behavior verified at phone and desktop widths.
- [ ] **D · Onboarding and groups — `src/features/identity/`, `src/features/groups/`.** Build sign-in, profile, creation, name slots, invitations and claim flow. Exit: a new organizer reaches an expense-ready group; an invited member joins the correct slot; expired links are recoverable.
- [ ] **E · Expense entry — `src/features/expenses/`.** Build the amount-first form, participant selection, split preview, expense list and detail. Use the F0 fixtures until A and C land. Exit: the hotel bill can be entered, reviewed and retried without losing the draft.
- [ ] **F · Journey tests — `tests/e2e/`, `tests/accessibility/`.** Prepare distinct sessions, route-level smoke tests and the Goa acceptance journey. Exit: tests run against fixtures first; mark which checks still require real persistence. Never hard-code a fake successful balance into the test setup for a real write.

**Integration gate 1:** Lead merges A and C, then B and the real client bindings, then D/E and F’s tests. Replace stubs for the first path. On two phones or isolated sessions, sign in, create Goa, save the hotel bill and claim Rahul’s slot. Reload both sessions. Both must show one ₹3,000 bill, the same three members and Rahul’s ₹1,000 share. Do not proceed on mock-only success.

### Wave 2 · Complete the beta in parallel

- [ ] **G · Home and balances — `src/features/home/`, `src/features/balances/`.** Build per-currency summaries, balance explanations, suggestions and partial/full repayment review. Use A’s results, not local debt formulas.
- [ ] **H · Activity — `src/features/activity/`.** Show paginated group events, corrections and payment reversals with actor, date and links. Preserve scroll position on return.
- [ ] **E · Corrections and shortcuts.** Add exact splits, edit/void, repeat, duplicate warnings and version-conflict recovery. Keep ownership of the expense module.
- [ ] **B · Reliability.** Complete settlement locking, revision history and permission tests. **Lead:** connect query refresh, real routes and session clearing. **C:** review visual consistency. **F:** run the complete Goa journey and failure cases against the real backend.

**Integration gate 2:** All §1 steps pass on persisted data. Invite a small group of testers only after §7 passes. Start P1 in a new wave, one owner per automation, after measuring where people struggle.

### Rules for every agent

1. Assign one task ID, one branch and one allowed path set. Only the lead edits shared contracts, routing, dependencies and CI. Only B changes migrations. Agents request shared changes from the owner instead of copying types or editing another lane.
2. For contract changes, send the lead the missing field/operation, example fixture and affected consumers. Land compatible changes and tests first, then rebase affected branches. Keep feature flags off for incomplete real-data flows.
3. Return a small PR with changed paths, tests run and results, screenshots for UI work, unresolved risks, and any mock still in use. The lead runs cross-feature tests on the merged result. Do not merge a screen that calculates its own ledger or bypasses authorization.

**Dispatch brief to copy:** “Read `plan.md` §§1–5 and your task in §6. Implement **[task ID]** from **[baseline commit]** only in **[owned paths]**. Use the shared client, fixtures and money rules. Meet **[exit check]**. Request shared changes from the lead. Return test evidence, screenshots where applicable, and remaining integration work.”

## 7. Beta release checklist

- [ ] **Correctness:** Goa passes, including the lost-response retry. Test odd paise, payer outside the split, exclusions, invalid precision, exact-total mismatch, void after settlement and two simultaneous attempts to settle the same debt.
- [ ] **Privacy:** Test unauthenticated, outsider, revoked member, reused invite and stale-session access through direct API calls, not just hidden buttons. Redact invite tokens, names, descriptions and amounts from telemetry. Verify logout clears user data.
- [ ] **Live sync gate:** On two signed-in accounts and a second device for one account, add a bill and record a repayment. Verify balances and activity without reloading. Confirm no unrelated account receives the event or data, and a disconnected device catches up after reconnect. Measure commit-to-render latency and verify retries do not duplicate entries.
- [ ] **Responsive quality:** Check 320, 390, 430, 768 and 1280 px widths, landscape, 200% zoom, long names, large values and open keyboards. Test real iOS Safari and Android Chrome, keyboard navigation, screen-reader announcements and reduced motion. No clipped amounts or hidden primary actions.
- [ ] **Speed targets:** At mobile p75, aim for LCP ≤2.5 s, INP ≤200 ms and CLS ≤0.1. Show save feedback within 100 ms. Test slow networks, reconnect, session expiry and older responses arriving late. A pending response must never overwrite a newer confirmed revision.
- [ ] **Operations:** CI passes lint, types, unit, integration, production build and end-to-end tests. Verify migration from an empty database, backup restore in staging, rollback procedure, error alerts and a way to report incorrect balances.
- [ ] **Usability:** Watch five people use phones without coaching. Target four of five completing the group → expense → settlement loop, a median under 15 seconds for a repeat equal-split entry, and everyone correctly identifying who pays whom. Fix any direction-of-payment confusion before adding features.

**Next action:** Approve the defaults, assign F0 to one lead, then distribute A–F from the same baseline. The first milestone is a real shared hotel bill on two phones, not six disconnected screens.
