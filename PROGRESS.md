# Progress

Canonical implementation tracker. Newest entries first. Milestones are defined in
[docs/ROADMAP.md](docs/ROADMAP.md).

## Current state (2026-10-24)

- **Milestone:** M1 Private Alpha is **feature-complete locally**. All M1
  slices are done and `npm run ci` is green. The first deploy is **blocked on
  owner approval** (see the readiness checklist in docs/ARCHITECTURE.md ›
  Deployment). **M2 JARVIS Alpha:** command layer ✅, presets ✅, `find` ✅,
  project commands ✅, planner `priorities`/`suggest` and task updates ✅
  (D-041), iPhone via Apple Shortcuts `/jarvis/ask` + JARVIS-only tokens ✅
  (D-042, on-device check needs staging), optional free OpenRouter AI ✅ (D-043,
  off until a key is set). **Staging deployed ✅** (2026-10-24,
  https://directory-staging.mchowcl.workers.dev); on-iPhone Shortcut check pending.
  **JARVIS Ask** ✅ locally (D-044): the web conversation is now the
  primary iPhone path; not yet deployed or tried on an iPhone. **M3:** search ✅ (offline too), files ✅ (read-only offline), library ✅ (offline too),
  offline editing ✅, wiki ✅. **M4:** habits ✅, calendar ✅, dashboard ✅, automations ✅, music ✅.
- **Works locally** (verified by automated tests):
  - Passkey owner setup and sign-in, sessions, sign-out.
  - Device tokens for native clients and scripts, full or JARVIS-only.
  - Settings: passkeys and tokens.
  - Tasks with one level of subtasks: status, priority, due date, notes,
    Open/Done/All filters, and a project filter.
  - Offline editing (queued, synced on reconnect) for tasks, projects,
    notes, journal, and inbox capture/discard, with conflict choice for
    notes and journal.
  - Projects: create, rename, describe, archive, delete (tasks are kept),
    progress bars, and a link to the project's tasks.
  - Owner-scoped private file upload, list, download, and delete.
  - Notes saved to the account: autosave, pin, conflict detection across
    devices, and a one-time migration of legacy Scratchpad notes.
  - Wiki: `[[links]]` between notes, create a note from a missing link,
    and backlinks.
  - Habits: weekday schedules, daily check-ins, streaks (offline too).
  - Calendar: month and day views, events (timed, all-day, multi-day,
    repeating), and tasks that are due (offline too).
  - Journal: one entry per day with mood, autosave, month list, and day
    navigation.
  - Inbox: quick capture (on Home and in Inbox) and triage into a task, a
    note, or today's journal.
  - Links between tasks, notes, projects, and journal days, with a
    cross-module picker and deep links.
  - Full JSON data export from Settings, and restore from an export
    (merge-only).
  - Library of PDFs/ePubs with reading progress, and an in-app ePub reader.
  - JARVIS Ask (`#/ask`): full-screen phone conversation over
    `/jarvis/ask` with the session cookie; Confirm and Cancel; keyboard
    dictation fallback; optional voice reply.
  - JARVIS text commands (tasks, projects, agenda, habit check-ins, links,
    notes, journal, capture, list, find) with preview,
    approve, results, history, and saved presets.
  - Universal search (`/` from anywhere), plus JARVIS `find`.
  - Automations: when a task is completed or a habit is checked in, run a
    saved command (journal, capture, note, add task).
  - Music: audio files, playlists, a player that keeps playing across
    modules, and tracks saved for offline listening.
  - PWA install and offline relaunch with the saved session.
  - Customizable Home dashboard (today, habits, recent notes, capture,
    status, modules), with the layout saved to the account.
- **Staging is deployed** (owner-approved, 2026-10-24). Owner setup, the
  iPhone passkey, Windows sign-in, and both device tokens are done, and the
  remote smoke exited 0 (see the log entry for what that proves).
  **Production is not deployed** (separate decision).
- **Design:** no Paper handoff yet. All screens are provisional
  (docs/MODULES.md › Design status).

### Verification commands and latest results

| Command | Result (2026-10-23) |
| --- | --- |
| `npm run verify` (fmt, clippy `-D warnings`, tsc, unit tests, builds, deploy dry run) | ✅ pass |
| `cargo test -p directory-core` | ✅ 117 passed |
| Vitest | ✅ 94 passed |
| `npm run test:handoff` | ✅ 50 passed |
| `npm run smoke` (isolated wrangler dev, software authenticator) | ✅ all checks passed |
| `npm run test:browser` (headless Edge, virtual passkey) | ✅ 31/31 |
| `npm run ci` after JARVIS Ask (2026-10-24) | ✅ core 133, Vitest 118, handoff 50, smoke all passed, browser e2e 33/33 |
| Staging: `BASE_URL=… npm run smoke` with tokens (owner, 2026-10-24) | ✅ exit 0; per-check lines not recorded |
| Staging: tokenless remote checks (2026-10-24) | ✅ health, anonymous 401s, app shell, security headers |

### Known issues and technical debt
- **CPU budget unmeasured:** ES256/RS256 verification in WASM has not been
  measured against the Workers Free 10 ms CPU limit. Check after first deploy;
  if needed, switch to `opt-level = 3` or Web Crypto verification.
- `rsa` 0.9 has advisory RUSTSEC-2023-0071 (Marvin timing). It affects
  private-key operations only; we only verify public-key signatures.
- Files: concurrent uploads can exceed the quota for the moment between
  insert and re-check; the one over is then rolled back (D-033). Orphaned
  blobs are retried only when their owner uploads or deletes again.
- Search: queries with non-ASCII letters are narrowed by their ASCII part
  and matched in Rust (D-038). Queries with no ASCII part scan the 100
  most recent rows per kind. Snippets read whole bodies. Move to FTS5
  when data grows.
- Offline: a link made offline shows only on the item it was made from
  until it syncs (D-037). An item triaged offline appears in
  Tasks, Notes, or Journal only after it syncs (D-036). A new edit queued in the instant between a replay finishing
  and the open editor learning the new version can show a spurious
  conflict (resolved with "keep mine"). A project deleted offline leaves
  its tasks showing the old project until the next sync refresh.
- `wrangler dev` must be restarted after rebuilding `apps/web/dist`.
- No CI pipeline yet. `npm run verify`, smoke, and browser e2e are CI-ready.
- iOS Safari is not verified on a device.

### Design dependencies
- Paper designs or `docs/DESIGN_HANDOFF.md` for the shell, auth, Tasks, Files,
  Projects, Notes, Journal, Inbox, and Settings.

### Unresolved decisions (need the owner)
- **Production deploy:** separate approval, after staging passes.
- **AI key (optional):** create a $0 OpenRouter key, then set
  `OPENROUTER_API_KEY` and a `:free` `JARVIS_AI_MODEL` (D-043).
  JARVIS works without it.
- **Mail feasibility** (docs/MAIL_FEASIBILITY.md): create the Google OAuth
  client (Testing → In production, unverified), and try consent on the
  school Microsoft account. Both need a staging host for the redirect URI.
- **In-page speech recognition for JARVIS Ask** (D-044): change
  `Permissions-Policy` to `microphone=(self)`. Security policy, owner
  approval. The browser vendor's speech service (Apple on iPhone) hears
  the audio; Directory gets text only. Until then, Ask uses keyboard
  dictation.
- **Deploy JARVIS Ask to staging** (`npm run deploy:staging`), then the
  iPhone steps in docs/JARVIS_ASK.md.
- **M4 time-based automations:** these need a Workers Cron Trigger (free
  tier) that runs saved commands with no signed-in request behind them.
  That is a new way of acting as the owner, so it is a security-policy
  change (AGENTS.md). Also needed: per-owner time zones (the client can
  report its IANA zone, converted with `Intl` in the Worker).
- **In-app PDF reader:** pdf.js, or serving PDFs inline (CSP change).
- Whether to delete the retired OneDrive copy of the repo (D-040).

### Next task
00000. **Refocus (D-051, 2026-12-02):** a shared home for two partners with
   Claude or ChatGPT as the assistant over MCP. Milestone M6 in
   docs/ROADMAP.md. Slices 1a (remember me, migration 0029) and 1b (partner
   invite, migration 0030) are done. **Sharing backend (D-052, migration
   0031, schema v31) is done**: share by proposal with redacted snapshots,
   accept/decline/counter/withdraw (sessions only accept), owner edits on
   shared tasks and events answer 202 + `Directory-Proposal`, immediate
   check-off, partner busy times without titles, and a slot finder in both
   zones. **Sharing UI is done** (Together screen, Private/Shared markers in
   task and event details, approvals with counter, slot finder, a notice when
   an edit waits for the partner). **Shared budget is done** (D-053,
   migration 0032, schema v32): goals, a partner's share on expenses, plan
   links, sharing a category (summary or detail), expense, or goal as a
   server-side projection without accounts, the balance, and manual
   settlement by the partner who is owed. **Redesign is done** (D-054):
   dark first, neo-brutalist cards and buttons, a bento grid, and Mine and
   Together dashboards with separate per-partner layouts (Home ›
   Dashboard). **Claude and ChatGPT over MCP are done** (D-055, migration
   0033, schema v33): OAuth 2.1 with PKCE, a passkey consent screen,
   read/write scopes enforced in `authenticate`, rotating refresh tokens,
   and Settings › Connected assistants with disconnect. **JARVIS and
   OpenRouter are retired** (D-056): no assistant inside Directory, Ask
   Directory opens the question in Claude or ChatGPT next to the connector
   setup, automations moved to Settings, and new JARVIS-only tokens are
   refused. **Partner chat and comments backend is done** (D-057, migration
   0034, schema v34): retry-safe sends, unread counts, read markers, comments
   on shared items, payload-free pushes, and the UI: chat at the top of
   Together, Comments on shared rows and in task and event details,
   `#/together?thread=…` deep links, unread badges, and offline sends.
   **Listen Together is done** (D-058, migration 0035, schema v35): songs
   shared from Music, one queue and clock per household, version-checked
   changes, and drift correction. **Staging is up to date** (2026-12-08):
   migrations 0025–0035 applied (schema v35), version 08093b3c deployed.
   Gate at slice 1b: verify ✅ (core 253, web 255), smoke ✅ (54), browser
   e2e 43/43 ✅ (the Planner failure was the tablet Unscheduled sheet; fixed).
0000. **Personal home redesign (D-050) is committed and pushed, not
   deployed** (slices 0–7). It adds migration 0028 (Budget, schema v28),
   which needs 0025–0027 first (item 000). Owner: look through the review
   captures (`SCREENSHOT_DIR=<folder> npm run test:browser`), then take a D1
   bookmark, migrate, and deploy to staging when ready. Check on a real
   iPhone: the tab bar, the vinyl player's audio and crackle, and the Home
   widgets.
000. **Reminders & Shared Task Categories v1.0 (D-049) is committed, not
   deployed** (0bd3c56). Owner: D1 bookmark, `npm run db:migrate:staging`
   (0025–0027, schema v27), `npm run deploy:staging` (adds the minute cron),
   the `VAPID_PRIVATE_KEY` secret (docs/STAGING.md §4.3a), then
   docs/NOTIFICATIONS.md › Manual verification. Live push is pending manual
   verification.
00. **JARVIS 2.0 (D-048) is on staging** since 2026-10-29 (owner-approved):
   migration 0024 applied, Worker version
   029a3cfb-abd1-451f-9f26-4115e6efea5a, health reports schema v24, and
   `/jarvis/chat`, `/jarvis/plan`, execute, and `/preferences` refuse
   anonymous callers (401). The security headers are unchanged. Restore
   point before the migration: bookmark
   `00000017-00000000-00005113-52464e90f66d589ea6e914d3e1f27fe8`.
   Owner next: create a device token in Settings and run
   `BASE_URL=https://directory-staging.mchowcl.workers.dev
   DIRECTORY_API_TOKEN=dir_… npm run smoke`, then docs/JARVIS_ASK.md ›
   iPhone test steps 5–7a. Free-form requests: the `OPENROUTER_API_KEY`
   staging secret exists (checked 2026-10-29, value not read), and the
   staging config now names `nvidia/nemotron-3.5-super-vl:free` with a zero
   price cap and no fallbacks, **committed but not deployed**. Owner:
   `npm run deploy:staging` (no migration), then the live eval in
   docs/STAGING.md §4.3. Until then Ask handles direct commands and says so.
0. Owner: run docs/PLANNER.md › Manual acceptance on a computer and an
   iPhone. The unified planner (D-047, d5a5bc7) is on staging since
   2026-10-29: migration 0023 applied, Worker version
   45ce805f-a341-4e20-a1bb-a400509824fe, health reports schema v23, and the
   new routes refuse anonymous callers (401). Restore point before the
   migration: bookmark
   `00000014-00000000-00005113-b2354a34b6ac8dd86f02a7d3e5fabbc0`.
1. Owner: approve and deploy JARVIS Ask to staging, then run the iPhone
   steps in docs/JARVIS_ASK.md (they include a confirmed "yes" on staging).
   Decide on `microphone=(self)` (D-044). Report any phrase JARVIS
   misunderstands; it becomes a parser test. After deploying D-045,
   check the Home Screen launch (docs/JARVIS_ASK.md › Unverified).
2. Optional: the Apple Shortcut (docs/IPHONE_SHORTCUT.md), and
   docs/STAGING.md §8 by hand and §9.
3. Mail OAuth feasibility, once the owner has created the clients.
4. Watch item: the intermittent "Offline edits" failure. Its likely cause
   is fixed (D-039); not proven.
5. Measure Worker CPU on staging (`/auth/login/verify`).

---

## Log

### 2026-12-15 — Softer Night palette (DESIGN.md › Colors)

- Night no longer glares: the cover yellow goes mustard (#e5c35a), pink goes
  dusty rose (#e098b5), mint goes sage (#8cc7a3), ink steps down to #e8e2cf,
  and outlines drop from bright cream (#e6dec2, 13.5:1 on the paper) to a
  mid-tone (#8a836e, 4.8:1). Status colours soften to match.
- New `--block` token for block shadows: ink in Light, #4a4539 in Night, so
  cards no longer sit on a bright cream slab. Shadow utilities in components
  use `var(--block)`; focus shadows keep `var(--edge)` so focus stays visible.
- Light is unchanged. theme.test.ts adds checks that #111111 stays readable on
  pink and mint in both themes and that Night outlines, blocks and the cover
  stay below glare limits. Checked with the design tour (Night, home, tasks,
  calendar). Web theme tests pass (21), web typecheck passes.

### 2026-12-12 — Together v2.1, M7: QA, review fixes and docs (D-064)
- Full tour of every Together section and Tasks at 1366×768, 1440×900 and
  390×844, light and night (60 captures): horizontal overflow 0 everywhere.
  Before/after table in docs/TOGETHER_V21.md §7; Overview went from 3,236 px
  of scroll at 1366×768 to 0.
- Independent reviewer (agent, screenshots only) fixes taken:
  unselected filter pills looked disabled (now ink outline, ink text);
  raw ISO dates in Activities, ledger, invitations and memories now use the
  short date (`shortDate`, now exported from lib/tasks); a Visible task row
  showed a "TASK" caps label in the checkbox column (now a disabled checkbox
  that says who can check it off); the active phone tab had yellow without
  an ink outline.
- Not taken (by design or left for later): the Together phone bar replaces
  the app tab bar (plan §2; More has "Back to Directory" and "All
  modules"); calendar Propose chip size and the clipped "8 a.m." label, week
  title clamping, mixed time formats, `scrollbar-gutter`, the dock covering
  the left column on long pages.
- `npm run test:browser`: all steps passed (on the M6 build); web unit tests
  260 passed after the fixes.
- D-064 recorded in docs/DECISIONS.md. No real-device testing was done.

### 2026-12-12 — Together v2.1, M6: art direction against DESIGN.md (D-064)
- Section headlines lose the "Together" caps eyebrow (DESIGN.md › Don't):
  the section name is the underlined word (`mark`) with "Together with
  {partner}" beneath.
- Finances' six-month chart gets "Show as a table" (every chart has a table
  equivalent), the same `<details>` pattern as Budget.
- Datebook favourites use a drawn `star` icon instead of the ★ glyph, and
  the unstarred state moves from `text-line` to `text-muted` for contrast.
- Paper texture: not added; DESIGN.md rules out gradients and soft effects,
  and cream/ink-black paper with hard shadows is the texture.
- Checks: typecheck, web component + together tests (18), tour (no
  horizontal overflow, light and night).

### 2026-12-12 — Together v2.1, M5g: Settings (D-064)
- Together › Settings: Navigation on the left; Calendar colours and Your time
  zone stacked on the right (no stretched panels); Share something and the
  shared list below. All controls unchanged.
- Checks: typecheck, tour (no horizontal overflow).

### 2026-12-12 — Together v2.1, M5f: Music (D-064)
- Together › Music is a listening room: the turntable (spins only while the
  shared session plays, still under reduced motion), a Solo / In sync chip,
  the transport (Join, Play/Pause for both, Previous, Next, device volume) and
  an "Up next" queue beside it. Sync, queue and solo switching are unchanged.
- Checks: typecheck, tour (no overflow at laptop/desktop/phone).

### 2026-12-12 — Together v2.1, M5e: Chat (D-064)
- Together › Chat: a conversations list (partner chat plus every shared
  item with comments, unread first with counts; chips across the top on a
  phone) and the open thread at full height (`MessageThread full`), with
  Seen, offline queueing and "Back to chat" unchanged.
- Global chat dock (`components/ChatDock.tsx`): on wide screens outside
  Together, a corner button "Chat with {partner}" with the unread count opens
  the compact thread. Phones keep the Together tab and its badge.
- Checks: typecheck, tour (no overflow at laptop/desktop; phone scroll 56).

### 2026-12-12 — Together v2.1, M5d: Memories (D-064)
- Together › Memories: a scrapbook (taped, slightly tilted cards grouped by
  year; tilt eases off on hover unless reduced motion) or a timeline, with
  add and remove. "From your calendar" lists past Together events not yet
  kept and turns one into a memory with Keep.
- The tour seeds a past joint event.
- Checks: typecheck, tour (no horizontal overflow).

### 2026-12-12 — Together v2.1, M5c: Datebook (D-064)
- Together › Datebook: an original SVG Date Jar (a slip per idea) that shakes
  and lets a paper slip rise and unfold with the drawn idea and an Invite
  button; reduced motion skips both. Filters (All, Favourites, Never tried,
  Not this time) narrow the list and the draw. Favourites are per device
  (localStorage) — the jar has no shared favourite field yet.
- Side column: Invitations (answer, it happened, put back, withdraw), Our
  weekend, and Rituals (Our rhythm slots, edited in Calendar).
- Checks: typecheck, tour (no horizontal overflow).

### 2026-12-12 — Together v2.1, M5b: Finances (D-064)
- Together › Finances: a large balance statement with "{partner} paid me
  back", a six-month stacked bar chart of who paid split expenses (owner
  colours), shared budget categories and goals with progress bars (over
  budget in red), and the ledger as a dated table of splits and payments
  with payee names.
- `ledgerMonths()` and `ledgerRows()` in lib/together.ts, tested. The tour
  seed creates a budget account so the split expenses exist.
- Checks: typecheck, Vitest (together: 18), tour (no horizontal overflow).

### 2026-12-12 — Together v2.1, M5a: Activities (D-064)
- Together › Activities has notebook tabs (Tasks, Habits, Goals, Projects,
  with counts), a Whose filter (Everything, Ours, Mine, partner) and a
  progress bar (done of total; goals sum saved of target). Rows keep every
  shared-item action (check off, who does it, how it counts, comments, stop
  sharing / make private). Empty tabs link to where the item is made.
- `activities()` in lib/together.ts, tested. Shared rows wrap cleanly at phone
  width.
- Checks: typecheck, Vitest (together: 16), tour (no horizontal overflow).

### 2026-12-12 — Together v2.1, M4: shared calendar (D-064)
- Together › Calendar runs the flagship engine (day/week/month/agenda,
  create/edit, recurrence, zones, All/Me/Partner/Together) above Find a time
  and Our rhythm.
- With a partner, the Calendar colours shared time by owner (your own items
  keep their kind colours; joint mint, partner pink, busy hatched) and shades
  mutual free time in week/day with a one-tap "+ Propose". The agenda's
  side-by-side column uses the partner's name.
- Colours and labels per owner are a per-device choice (`lib/owners.ts`,
  Together › Settings › Calendar colours), also used by the Overview.
- The grid opens at 8:00 before 6 a.m. instead of at midnight.
- Checks: typecheck, Vitest (owners, couple, planner: 28), tour (no
  horizontal overflow on 4 routes × 3 sizes).

### 2026-12-12 — Together v2.1, M3: calendar-first Overview (D-064)
- `modules/together/overview.tsx`: partner status (now/next for both), an
  interactive week (prev/this/next), both schedules time-placed with
  ownership colours (you accent, partner pink, together mint, private busy
  hatched, rhythm dashed), mutual free time shaded, and a selected day with
  item detail (Comments, Open in calendar) and one-tap Propose on free
  windows. The rail has the next joint plan (fixed: `level === "together"`
  only), decisions with Accept/Decline/withdraw, joint-task progress with
  check-off, and the balance. Phone gets a day strip with owner dots.
- `lib/couple.ts`: `coupleItems` (also used by Calendar) and `freeTogether`,
  with tests. The extra layout widgets default to none (`week` removed from
  core and web); Edit layout still adds them below.
- Tour: scroll 0 at 1366×768 and 1440×900, no horizontal overflow; phone
  406px. Checks: core preferences tests (10), clippy, typecheck, Vitest
  (couple, preferences, together, modules: 30). The e2e moved check-off and
  comments to Settings, settle to Finances, and the layout step adds Find a
  time; not run yet (M7).

### 2026-12-12 — Together v2.1, M1–M2: audit and workspace (D-064)
- M1: docs/TOGETHER_V21.md (audit, IA, wireframe, plan) and
  `scripts/together-tour.mjs` (two seeded partners, screenshots at
  1366×768, 1440×900 and 390×844 in both themes, overflow metrics).
- M2: Together is a sub-directory: `#/together/<section>` for Overview,
  Calendar, Chat, Activities, Finances, Datebook, Memories, Music and
  Settings. Desktop has a secondary sidebar, and the phone a bottom bar (4 + More,
  with Back to Directory) replacing the global tab bar. Badges show unread on
  Chat and decisions on Overview. Each partner can reorder, hide or reset
  sections (preferences `together_nav`, validated in core). Old links
  redirect: `?thread=` → Chat, `?share=` → Settings. Components moved to
  `modules/together/parts.tsx`; the e2e uses the new routes.
- Checks: core preferences tests (10), clippy, web typecheck, the Vitest
  suites for modules, together and preferences (23), and the tour on 3 routes.
  Sections still reuse the v2.0 widgets; M3–M5 redesign them.

### 2026-12-11 — Together v2 on staging (owner approved)
- Restore point before migrating: bookmark
  `0000005d-00000000-0000513f-d3b23266a46b86ebcb70fdd596e26c50`.
- Migrations 0037–0040 applied; Worker version
  4d15e05c-46e0-4d0c-a3d5-21bcaba51d5e deployed. Health reports schema v40;
  rhythm, jar, privacy bulk and messages refuse anonymous callers (401); the
  CSP header is unchanged.
- Owner next: the signed-in staging smoke (`BASE_URL=… DIRECTORY_API_TOKEN=dir_…
  npm run smoke`) and the iPhone checks in HANDOVER.md.

### 2026-12-11 — `npm run ci` after Together v2 (owner asked)
- verify ✅ (core 269, Vitest 252, handoff 50, deploy dry run), smoke ✅,
  browser e2e 41/41 ✅ after fixing the script: task steps clicked "add",
  which also matches the header's "Quick add task" and predates the
  Create → Add editor (new `addTask` helper with the exact label); the
  Together layout check now expects the D-063 default widgets.

### 2026-12-11 — Together v2, M8: docs, tests, handover (D-063)
- docs/ARCHITECTURE.md: the D-063 routes (visibility, assign, joint edits,
  privacy move and bulk, rhythm, jar, the slot finder's buffer/window/work
  params, the partner-write quota). docs/DECISIONS.md: D-063 addendum for
  M3–M7 and known limits. HANDOVER.md: status, owner steps, iPhone checks.
- Checks: core tests 269, web lib tests (couple, together, preferences),
  smoke. `npm run ci` and the staging deploy wait for the owner.

### 2026-12-11 — Together v2, M7: compact chat, revocation audit (D-063)
- The Together chat is a short strip by default (Expand / Compact toggle).
- Revocation audit: every API response is `no-store`, the service worker
  never caches `/api/*`, and partner data (shared items, busy times, jar,
  rhythm, chat) is fetched live and never written to IndexedDB, so unsharing,
  making an item private or unlinking takes effect on the partner's next load.
  Assistants: disconnect in Settings revokes the token (D-055).

### 2026-12-11 — Together v2, M7: assistants, music, quotas (D-063)
- MCP knows the three contexts: `visibility` (private/visible/together) on
  create_task and create_event, and the instructions say never to reveal a
  partner's private items and that it has no chat access. Core oauth test and
  smoke: assistant tokens are refused on messages, jar writes and rhythm writes.
- Mini-player: what's playing shows above the phone tab bar (bottom right on a
  computer) everywhere but Music, with transport and stop.
- Solo switching: joining Listen Together pauses your own music instead of
  clearing it; "Back to my music" resumes it; playing your own music again
  leaves the shared session on this device.
- Quota: 200 partner writes (chat sends, proposals, jar adds) per person per
  10 minutes, 429 `rate_limited` with Retry-After; fails open like sign-in.
- Checks: core clippy, worker clippy (wasm), web typecheck, smoke passes.


### 2026-12-11 — Together v2, M6: Date Jar, invitations, timeline, weekend (D-063)
- Migration 0040 (schema v40): `together_jar`, one JSON row per idea or
  memory, scoped to the household. Core `together::jar` (tested): ideas wait
  in the jar; either partner invites the other for a day (today or later);
  only the invited partner answers "I'm in" or "not this time"; "it
  happened" puts it on the timeline; memories need a day. Up to 500 per
  household. `GET/POST /api/v1/together/jar`, `POST/DELETE …/jar/:id`.
- Together widgets (core-allowed, in the default layout): **Date jar** (add,
  pull one out at random, invite, answer, withdraw, it happened), **Our
  timeline** (newest first, add a memory), **Our weekend** (joint events,
  rhythm and dates on Saturday and Sunday). An invitation never books time.
  No counts, streaks or scores. Rituals are the Our rhythm times (M3).
- M5 audit: no code change needed. Routine joint edits apply at once; only
  calendar commitments, money, assignments handed to the partner, ownership
  and deletion propose; accept, decline and counter refuse MCP and token
  callers (`session_required`); stale checks, idempotency and the audit
  trail are D-052's.
  Smoke: invite, the inviter can't answer, partner yes, done, delete.

### 2026-12-11 — Together v2, M4: couples dashboard widgets (D-063)
- Together gains two widgets, in the default layout and allowed by core
  preferences: **Ours** (joint open tasks by due date, joint events in the
  next 7 days, joint habits; each opens its thread) and **Our rhythm** (moved
  out of Find a time into its own card). Layouts stay per partner (D-054);
  someone with a saved layout adds the new cards from Edit layout. Light,
  dark and night themes and the phone-first grid were already in place.
  Tested: `ours` (web lib).

### 2026-12-11 — Together v2, M3 slice 4: agenda and side-by-side (D-063)
- Calendar gains an Agenda view: two weeks from the anchor, only the days
  that have something, each day opening the day view. With a partner and
  the All filter, each agenda day shows You and Partner side by side (joint
  items in both; the partner's private time as anonymous Busy). The day/week
  help text no longer shows in Month or Agenda. Hideable event fields were
  already in place (notes, location via `omit`, M1).

### 2026-12-11 — Together v2, M3 slice 3: Our Rhythm (D-063)
- Migration 0039 (schema v39): `household_rhythm`, one JSON row per
  household. `GET/PUT /api/v1/together/rhythm`: up to 14 weekly times
  (day, start, end, label) and `paused_until` (today to 92 days ahead), set
  by either partner at once. A pause that has ended is dropped on read.
  Core `together::rhythm` validates (tested).
- Together › Free time has an Our rhythm editor (add, remove, pause for a
  week, resume). The calendar shows rhythm times as soft joint markers that
  never block time or count as busy; tapping one opens Together.
  Smoke: set, partner reads, bad times and long pauses refused.

### 2026-12-11 — Together v2, M3 slice 2: Find a Time options (D-063)
- Find a time takes a preferred window (any, mornings, afternoons,
  evenings; in each partner's own zone), a buffer around busy time (0–120
  min) and "outside work hours" (each partner's planner hours, 09–17 Mon–Fri
  when unset). One tap still proposes the slot as a joint event; an empty
  calendar is never taken as a yes. Core `slots::pad` and
  `slots::work_busy` (tested); smoke checks evening slots and the 400s.

### 2026-12-11 — Together v2, M3 slice 1: the couple calendar (D-063)
- Calendar has a Whose calendar filter (All, Me, Partner, Together) once a
  partner has joined. The partner's Visible and Together events show with
  titles; their private time shows as untitled Busy blocks (busy time already
  explained by a shared event is not repeated). Partner items are read-only:
  no drag or keyboard move, and tapping one opens its comments. Your own
  joint events count as Together (`lib/couple.ts`, tested).
- The busy feed (and Find a time) now counts scheduled work sessions and
  focus blocks, not only events; skipped sessions free their time. Tasks
  with only a due date block nothing (`slots::block_busy`, tested; smoke).

### 2026-12-11 — Together v2, M2 slice 4: personal kinds are Visible-only (D-063)
- Notes, reminders, journal entries and inbox items can be Visible: the
  partner reads them on the Together screen, never edits them. Core
  `Kind::joinable` refuses Together (`403 visible_only`); asking for Together
  on create falls back to Visible. New notes, reminders and inbox items take
  the module default level. Notes have the who-sees-it picker (Together
  hidden for these kinds). Smoke: Visible note read by the partner, a joint
  note refused. Not done: the picker in Reminders, Journal and Inbox
  screens; journal entries have no create hook (PUT is an upsert).

### 2026-12-11 — Together v2, M2 slice 3: recurring splits (D-063)
- Migration 0038 (schema v38): a recurring expense can carry the partner's
  share; each posted occurrence is split. A split expense (one-off or posted)
  becomes Visible unless the request chose a level, so the ledger counts it
  once. Budgets already had selective disclosure (summary categories), unequal
  splits, goals and settlement by the one owed (D-053).
- Checks: core tests (263), clippy (core and wasm), web typecheck, budget
  tests, smoke (all passed). Staging needs 0037 and 0038.

### 2026-12-11 — Together v2, M2 slice 2: shared habits (D-063)
- A Visible or joint habit shows the partner its streak and the last 30 days
  of check-ins (progress); "Streak only" in the habit editor leaves the days
  out (summary, `omit: ["checkins"]`; `detail: summary` works for habits too).
  The Together screen lists habits with their streak.
- shortcut: the partner view counts days in UTC.
- Checks: core tests, clippy (core and wasm), web typecheck, `lib` tests,
  smoke (all passed).

### 2026-12-11 — Together v2, M2 slice 1: joint tasks (D-063)
- Per-person completion: with `completion = each` every partner checks off
  their own part (`task_completions`); the task closes when both have, and
  reopens when either un-checks. Shared items carry `done_by`.
- Together screen: Mine / partner / Both / Unassigned per joint task (handing
  it to the partner asks them), the owner picks how it counts as done, Visible
  rows have no check box and the owner can make them private. Fixed: reopening
  a shared task sent `open`, which the server refuses; it sends `todo`.
- Checks: core tests, clippy (core and wasm), web typecheck, `lib` tests,
  smoke (all passed).

### 2026-12-11 — Together v2, M1 backend: Private, Visible, Together (D-063)
- Migration 0037 (schema v37): `shares.level`, `comments`, `completion`,
  `task_completions`, `categories.visibility`, the privacy cutoff and the
  `privacy_runs`/`privacy_run_items` log. Unassigned joint tasks become `both`.
- Core: levels with item > module > system defaults (`preferences.privacy`),
  `set_level`, `after_create`, `assign`, `edit_joint`, `needs_approval`
  (routine joint edits apply at once; time, money, deletes, hand-overs and
  joining/leaving are proposals), the one-time fail-closed move to Visible
  with summary, rollback and bulk.
- Worker: create routes for tasks, events, habits, projects and budget goals
  apply the level (fail closed to Private); new routes `PUT
  together/visibility|assign/:kind/:id`, `PATCH together/items/:kind/:id`,
  `privacy/migration` (GET/POST), `privacy/migration/rollback`,
  `privacy/bulk`. Comments need `comments = 1`.
- Checks: core tests (261) and clippy (core, worker wasm); `npm run smoke`
  all passed (new Visible/Together/migration steps).
- UI: a Private/Visible/Together selector in task and event details
  (replaces the Private/Shared marker), Settings › Privacy (module defaults,
  change-all, the move summary with its exceptions, undo), and the app calls
  the move once signed in. Checks: web typecheck, `lib` tests (240).
- Quick task and New task have a "who sees it" picker; a category can set the
  level for new items filed in it (Categories manager), which the client sends
  as `visibility` (categories are attached after create). Smoke passed.
- Not yet: a picker in context menus (the details selector covers it).

### 2026-12-10 — Categories module replaces Projects (D-062)

- `modules/Categories.tsx` takes the Projects slot (nav, Modules, `g k`):
  per-category progress over tasks (subcategories included), open tasks and
  reminders that open in Tasks and Reminders, and the Categories manager.
  Deep link `#/categories?category=`.
- Projects data, API, backup and planner are unchanged; project links now
  open Tasks. Browser e2e steps moved from Projects to Categories (not run).
- Checks: web typecheck, `categories`, `links`, `modules`, `shortcuts` tests.
- Staging (2026-12-10): deployed, version 38d5b959 (no migration; health
  schema v36, the served bundle matches the local build).

### 2026-12-09 — Tasks without projects; subcategories (D-061)

- Tasks no longer show projects: no project filter, no project field in task
  details, and no project label on rows. Categories are the one way to group
  tasks. The Projects module drops its "View tasks" link. The API and
  existing `project_id` values are unchanged.
- Subcategories (D-061, migration 0036, schema v36): a category can sit
  under one top-level category. Core refuses deeper nesting, foreign or
  unknown parents, and moving a category that has subcategories. Deleting a
  parent moves its subcategories to the top level. Filtering by a parent
  also shows items in its subcategories (Tasks and Reminders).
- The Categories manager is now a tree. Tap a category to edit its name,
  icon, colour (swatches) and parent. "+ Sub" adds a subcategory. The task
  and reminder picker groups subcategory chips under their parent.
- Category icons: a grid of 24 suggested icons (`SUGGESTED_ICONS`), a "no
  icon" choice, and a field for any other glyph, both when editing and when
  creating a category.
- Dropdowns: every `<select>` drops the native arrow for an ink chevron, and
  its options use the panel and ink colours (one rule in `index.css`).
- Staging (2026-12-09): migration 0036 applied (schema v36), version
  5758352a deployed; health ok, `/api/v1/categories` refuses anonymous
  callers (401). Restore point before the migration: bookmark
  `0000003f-00000010-0000513c-74b0a6b4cd31a68452a1b7d2080de6af`.
- Tasks: three boxes — new task, filter (Open/Done/All, category, group,
  categories), and the list. Staging (2026-12-09): version 37079917 deployed
  (no migration); health ok, schema v36.
- Tasks: Create opens a new-task editor in the right column (where Plan is);
  nothing saves until Add at its bottom. Staging (2026-12-09): version
  f072d265 deployed (no migration); health ok. Enter in the title or
  estimate adds (version 2e7ec95a).
- Tasks: side panels stack, last clicked on top; categories manager puts
  the new-category form first and drops icons from the UI. Staging
  (2026-12-09): version 0019ff37 (no migration); health ok.

### 2026-12-09 — Brutal notebook: app icon (D-060)

- Favicon, PWA and apple-touch icons now use the Wordmark logo tile: a pink
  tile on an ink border, with an ink ring and dot. This replaces the dark
  terminal chevron. `scripts/generate-icons.mjs` draws the same tile. The
  full-bleed PNGs leave out the border, because iOS and maskable icons crop
  the corners.
- The service worker cache version now hashes the precached `public/` files,
  so a change to the icons alone still invalidates the old shell cache.
- Verified: `npm run verify` and `npm run test:browser` are green. `npm run
  smoke` could not start, because another project's workerd held port 8799.

### 2026-12-08 — Brutal notebook, milestones 4–8: modules, dialogs, finish review (D-060)

- Every module on the system: 2px ink stickers instead of thin boxes,
  inputs with an ink edge and a block-shadow focus, pills for small
  actions, filters and tabs, dashed band notes for offline states, drawn
  chevrons, labelled `PriorityTag` stickers, and calendar items as
  yellow/pink/dashed/dotted stickers.
- Dialogs and entry screens share the `Wordmark`; the Shortcuts, Quick task,
  snooze menu and Edit layout surfaces use hard shadows.
- Legacy styling removed: `bg-tidal` and the violet/periwinkle aliases.
  This fixes Budget's income bars, which filled an undefined colour.
- Fixes from the independent finish review:
  - The Home cover holds two widgets and gets a fore-edge.
  - A disabled Today button now looks pressed.
  - Checkbox hit areas are bigger.
  - On phones, the Today widget shows the due label below each title.
  - Fixed a 7px phone overflow in the module grids.
  - At xl, the Index tile is no longer pressed alongside the current page's
    tile.
  - The sync dot has a different shape when status isn't OK.
- Gate: verify ✅ (core 256, web 240, handoff 50), smoke ✅, browser e2e ✅
  (all steps). Not deployed or pushed.

### 2026-12-08 — Brutal notebook, milestones 2–3: system, shell and Home (D-060)

- Branch `redesign/brutal-notebook`. Tokens rebuilt from the owner's
  reference image: cream paper and warm band, 2.5px ink outlines, rounded
  stickers on hard block shadows, pill buttons, Archivo display type, mono
  remapped to Geist (`font-code` for real code).
- Shell: the sidebar is replaced by a header band with yellow page tiles
  and an Index tile listing every page; phones and tablets keep a bottom
  tile bar (Home is "Today", Modules is "Index").
- Home: a spread with the date headline, suggestion, counts and the yellow
  cover holding the lead widget; the rest of the layout sits on the band.
- E2E updated for the new tab labels, caps panel titles, and the taller
  Home header in the drag step.
- Gate: verify ✅ (core 256, web 240, handoff 50), smoke ✅, browser e2e
  41/41 ✅.

### 2026-12-08 — Notebook redesign: ruled pad and drag to arrange (D-059)

- Light theme: the page is a ruled notebook pad (blue rules, red margin
  line from md up); Night is unchanged.
- Edit layout (Home and Together): drag a widget by its title bar onto
  another to take its place, with a mouse or touch; buttons stay for the
  keyboard. `placeWidget` has a unit test; browser e2e drags Capture onto
  Today and checks the saved order.
- Gate: verify ✅ (core 256, web 240, handoff 50), smoke ✅, browser e2e
  41/41 ✅.

### 2026-12-08 — Notebook redesign, slices 4–5: modules and docs (D-059)

- Modules: pill buttons, chips, filters and view switches are square
  (Calendar, Budget, Reminders, planner, categories, share links); round
  shapes stay only for status dots, swatches, progress tracks and the
  record player. Text glyphs used as icons (✓ ✕ × ⚑ ↑ ↓) are drawn icons
  or a warn dot with an accessible name.
- Docs: DESIGN.md rewritten for the notebook system; AGENTS.md no longer
  requires an approved Paper design (D-059); PRODUCT.md points at D-059.

### 2026-12-08 — Notebook redesign, slices 2–3: shell, Home and Together (D-059)

- Shell: the sidebar is a notebook index with a pink binding spine, ruled
  rows and a highlighted current page; the phone tab bar has a pink strip,
  square tabs and a solid ink Ask button; the header is solid paper.
- Home: a date header with the weekday highlighted replaces the greeting;
  Today leads (raised, two by two on desktop) and marks the next event;
  Reminders and Capture follow; Suggested next sits beside the lead.
  Layout controls moved behind Edit layout (shared `LayoutEditor`, drawn
  arrow icons). Saved layouts are untouched; only defaults changed.
- Together: one page for both entry points. It owns its saved layout,
  leads with Next together, then approvals and free time; chat, shared
  costs and Listen Together are one click away. `#/home?view=together`
  redirects there; thread links scroll to the chat.
- Two-column grids start at `lg` so tablets beside the sidebar stay one
  readable column.
- Tests: `canonicalHash` unit test; e2e moved to Edit layout and the new
  default order; the design tour waits for Home without the greeting.

### 2026-12-08 — Notebook redesign, slice 1: tokens and shared components (D-059)

- New tokens in `index.css`: ivory/ink light theme and a matching night,
  yellow highlighter, pink binding, mint; square radii; hard offset shadows
  opt-in (`raised`, `hard`); themed selection, caret, focus and scrollbars.
- `text-link` for readable link colour; borders, rings and focus use ink.
- Button, Panel, StatusChip, Empty and inputs restyled; Suggested next is a
  plain page with a highlighted pick instead of the gradient hero.
- A device that never chose a theme follows the system (saved choices kept).
- `npm run ci` green (e2e updated for the new night colour and suggestion copy).

### 2026-12-08 — M6 goal re-audit; Listen Together local volume
- Re-checked the M6 brief against HEAD c06c849: sharing, approvals,
  assignment, slot finder, budget sharing, redesign, MCP, JARVIS retirement,
  chat, and Listen Together were already built (D-052–D-058) and on staging.
- Gap fixed: Listen Together ignored the device volume. It now uses it, with
  a "Volume on this device" slider while joined (D-058).
- Gate: `npm run ci` ✅ (core 256, Vitest 238, handoff 50, smoke, browser
  e2e all steps).

### 2026-12-08 — Staging release
- D1 restore point before migrating: bookmark
  `0000002d-00000000-0000513b-3df98d5b3225afdaedd1403e5b4addfa`.
- Applied migrations 0025–0035; `migrations list` shows none pending and
  health reports `schema v35`, storage bound.
- Deployed version `08093b3c-d694-49f6-8f2e-73d60c2d9009` to
  https://directory-staging.mchowcl.workers.dev.
- Remote smoke: health, anonymous 401 on every route, app shell, and
  security headers pass. The first run right after the deploy saw 404s from
  the old version still being served; a re-run passed. The token checks (file
  round trip, task persistence) need the owner token
  (docs/STAGING.md §8) and were skipped.

### 2026-12-08 — Listen Together (D-058)
- Migration 0035 (schema v35): `listen_sessions`, one per household.
- `GET/PUT /api/v1/listen` and `GET /api/v1/listen/files/:id/content`:
  only shared audio enters the queue or streams; stale changes answer 409
  with the current session; assistants get 403.
- Music has a Share… link per track; Together's Share something lists songs.
  The Listen together panel polls every 3 s, steers a local player to the
  shared clock (seek at ≥ 1 s, ±5% speed above 80 ms), and advances on end.
- Core tests for the clock, conflicts, and the queue rules; web tests for
  the clock offset and correction; smoke for sharing, conflicts, Range
  streaming, and private songs; browser e2e for share, queue, play, pause.

### 2026-12-08 — Partner chat and comments, UI (D-057)
- Together opens with the chat (`#/together?thread=chat`); a shared row's
  Comments link, and Comments next to the Shared marker in task and event
  details, open `#/together?thread=<kind>:<id>`. Polls every 10 s while open
  and marks the thread read; "Seen" under your last message.
- Unread badges on the Together sidebar item and the phone Modules tab, one
  shared poller (30 s, on navigation, and after reading).
- Offline sends go through the outbox (`message.send`) and show "Waiting
  to send"; the server stores each `client_id` once, so replays are safe.
  A send whose item was unshared meanwhile is dropped with a notice.
- Web tests for thread keys, merging, pending sends, and the replay; browser
  e2e covers an offline send, the badge, reading, and a comment.

### 2026-12-08 — Partner chat and comments, backend (D-057)
- Migration 0034 (schema v34): `messages` and `message_reads`.
- `/api/v1/messages` (list, send, read, unread). Sends are idempotent per
  `client_id`; comments need a shared item; no partner → `409 no_partner`.
  Assistants are refused.
- Each new message queues a push notice for the partner, sent at once
  without its text ("New message from your partner", deep link to the
  thread).
- Core tests for chat, retries, comments, validation, and the notice; smoke
  covers the partner flow and the assistant refusal.

### 2026-12-08 — Retire JARVIS and OpenRouter (D-056)
- Removed: the JARVIS console and side panel, the Ask conversation, speech,
  presets, `/api/v1/jarvis/*`, the OpenRouter call and its config, and
  `eval:jarvis`. Docs JARVIS_ASK, JARVIS_SHORTCUTS, and IPHONE_SHORTCUT are
  deleted.
- Ask Directory: a question box with "Ask Claude" and "Ask ChatGPT" links
  (prefilled, nothing sent until the person sends it), above the MCP
  connector panel. Automation rules now live in Settings and still run on
  the deterministic engine.
- `POST /auth/tokens` with `scope: "jarvis"` → `400 token_scope_retired`;
  old JARVIS-only tokens stay `403 token_scope`. Tables are kept.

### 2026-11-03 — Personal home redesign, slice 7: design review captures (D-050)
- `SCREENSHOT_DIR=… npm run test:browser` now also saves Home, Tasks,
  Calendar, Reminders, Habits, Budget, Music, JARVIS, Notes, and Settings at
  390 px (phone, 2x), 820 px (tablet, 2x), and 1440 px (desktop), in light and
  dark (`review-<route>-<size>-<scheme>.png`, 60 images). Without the
  variable the step is skipped. Captures are Chromium device emulation, not a
  real iPhone or iPad.
- Fixes from the review: sentence case left on Calendar (Today, + New,
  Unscheduled, Filters, Try again), Notes (+ New), Settings (+ Add), and the
  Home status widget (Checking, Recheck); "JARVIS" in the JARVIS and
  scheduling panel titles; Panel titles keep at least 10rem before actions
  wrap (Reminders on tablet showed "Remi…"); a styled upload button on
  Music; the Tasks category filter and the device-token name no longer
  shrink to a sliver on phones; no scrollbar under the Budget tabs.
- Design tool: Paper Desktop wasn't running during the D-050 redesign, so it
  was designed and checked directly in the running UI (these captures),
  not in Paper.
- Gate: verify ✅ (core 246, Vitest 248, handoff 50), smoke ✅, browser e2e
  all steps ✅ (captures reviewed after the fixes).

### 2026-11-03 — Personal home redesign, slice 6: consistency pass (D-050)
- Sentence-case controls on every remaining screen except Library (Tasks,
  Reminders, Projects, Notes, Journal, Files, Inbox, Settings, JARVIS,
  Ask, sign-in, planner details, shared components); "Try again" for retry.
  Provisional markers removed; docs/MODULES.md design status updated.
- Gate: verify ✅ (core 246, Vitest 248, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-03 — Personal home redesign, slice 1 polish: Home at a glance and widget sizes (D-050)
- Home shows a line under the greeting: next or current event, due today,
  overdue (tasks and reminders). Widgets can be set full or half width with
  a button, saved to the account with the layout (optional `wide` list,
  validated in core). Home buttons in sentence case.
- Tests: core preferences (sizes validated, hidden widgets dropped), Vitest
  `glance`, smoke (sizes keep shown widgets only), browser e2e (glance line,
  size toggle reaches the server).
- Gate: verify ✅ (core 246, Vitest 248, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-03 — Personal home redesign, slice 5: Calendar split view (D-050)
- "Split with tasks" puts open tasks, grouped by due date, beside the
  calendar on wide screens; remembered per device. Each task shows its due
  date and, separately, its planned time; drag to the grid, or Place and
  Suggest times without a mouse; complete from the pane.
- Tests: Vitest `taskAgenda`; browser e2e split step (toggle, reload keeps
  it, complete from the pane reaches the server).
- Gate: verify ✅ (core 246, Vitest 246, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-03 — Personal home redesign, slice 4: Habits grid (D-050)
- Each habit shows a 20-week grid with distinct done, missed, rest, and
  open-today states (shape and colour), blank before it began, with a key
  and a screen-reader summary. Schedules are respected: unscheduled days are
  rest, never misses.
- Quiet celebrations: "All done for today.", milestone words at 7, 30, 100,
  and 365 days, and the "done" UI sound. Sentence-case controls.
- Tests: Vitest habit grid states, weeks, and completion; browser e2e checks
  the grid summary and the all-done note.
- Gate: verify ✅ (core 246, Vitest 245, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-03 — Personal home redesign, slice 3: vinyl player (D-050)
- Music screen leads with a turntable tied to real playback (record turns
  only while playing, still under reduced motion; tonearm follows the
  position), large transport, seek, per-device volume, and "up next".
- Optional record crackle synthesized with Web Audio: off by default, an
  intensity slider, plays only while music plays, no audio before a press.
- Play files from this device without uploading (this session only, said
  plainly). Player bar restyled with icon transport and a seek slider.
- Home gains Budget (this month) and Music (mini-player) widgets; core
  `WIDGETS` accepts `budget` and `music`.
- Tests: Vitest `lib/crackle.test.ts`; browser e2e Music step checks the
  crackle setting survives a reload and the Home mini-player controls play.
- Gate: verify ✅ (core 246, Vitest 242, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-03 — Personal home redesign, slice 2: Budget (D-050)
- New Budget module: accounts with opening and derived balances, expenses,
  income, and transfers (excluded from totals), categories with monthly
  budgets, recurring templates recorded when due (pending until then),
  overview with income/spending/net, six-month and category charts (each
  with a table), date range presets, transactions with filters.
- CSV export, and CSV import with a row-by-row preview, duplicate skipping,
  and idempotent chunked inserts. One currency (default CAD) in minor units.
- Migration 0028 (schema v28), `/api/v1/budget` routes (all authenticated,
  owner-scoped), offline queue ops, `g m` and Alt+M shortcuts.
- Not in the JSON export yet (CSV export covers transactions).
- Tests: core budget tests, Vitest (`lib/budget.test.ts`), smoke budget
  check, browser e2e Budget step.
- Gate: verify ✅ (core 246, Vitest 240, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-03 — Personal home redesign, slice 0: shell (D-050)
- Authored SVG icon set replaces text glyphs (sidebar, Modules, tab bar).
  Sidebar groups: main, Plan, Write and read, Listen, System. Phone tabs:
  Home, Tasks, JARVIS, Calendar, Modules.
- One sync/offline indicator with a detail popover replaces the status
  chips. JARVIS side panel on desktop (header toggle, Ctrl/⌘+.).
- Keyboard shortcuts from one list: `/`, `g` + letter navigation, Alt+N,
  Ctrl/⌘+J, Ctrl/⌘+., and `?` for a searchable help dialog. They stay out
  of fields and show platform key names.
- Per-device settings (density, interface sounds off by default) in
  Settings › This device. Paper grain texture, motion tokens, sentence-case
  panel titles, accent primary buttons. PRODUCT.md and DESIGN.md added.
- Paper Desktop wasn't running, so the redesign was done in the UI.
- Tests: Vitest (shortcut matching, platform labels, typing guard, device
  settings); browser e2e updated for the new tab bar and sentence case.
- Gate: verify ✅ (core 239, Vitest 224, handoff 50), smoke ✅, browser e2e
  all steps ✅.

### 2026-11-02 — Reminders & categories, slice 6: conflict recovery (D-049)
- A reminder edit that clashes with another device's (queued or online)
  now saves its non-clashing fields and keeps this device's values for the
  rest on the device, instead of dropping the whole edit. Stale occurrence
  actions (snooze or reopen of a passed occurrence) are kept too.
- Reminders › *sync conflicts*: both versions in words, with *use this
  device's* / *keep other device's*, or *apply to the current one* /
  *discard*. Nothing is lost until the owner chooses.
- Tests: Vitest (split and keep, the whole edit kept on a second clash,
  stale actions, merge per reminder, field values in words); browser e2e
  (another device renames, this device's rename is kept, the owner picks
  it, and the server takes it).
- Gate: verify ✅ (core 239, Vitest 213), smoke ✅, browser e2e 40/40 ✅.

### 2026-11-02 — Reminders & categories, slice 5: Calendar, projects, JARVIS (D-049)
- Calendar shows scheduled reminders (🔔, own tone, *Reminders* filter,
  recurring ones expanded to their occurrences); a click opens the
  reminder. They never feed time blocking. Projects list their open
  reminders.
- JARVIS (deterministic parser): create (date, time, "in N hours",
  repeats with weekdays, linked task or "this project"), list overdue /
  today / upcoming / search, snooze, complete, move, add or remove
  categories on a task or reminder (creating missing ones), create a
  category, and propose reminders for task deadlines (≤ 10). Every change
  is a confirmed plan step with undo; a gentle nudge for reminders overdue
  over 7 days. "remind me to" now makes a reminder, not a task. Ask sends
  the device's time zone. The free model has no reminder actions yet.
- Fixed a Notes race found by browser e2e: a click on a note right after
  the list painted could be overwritten by the "select the first note"
  effect (`Notes.tsx`, functional update).
- Gate: verify ✅ (core 239, Vitest 208, handoff 50), smoke ✅, browser e2e
  40/40 ✅ (new Reminders × JARVIS, Calendar, Projects step), eval:jarvis ✅
  (parser 13/13, free-form 8/8, no data changed).

### 2026-11-01 — Reminders & categories, slice 4: notifications (D-049)
- Core `notifications`: VAPID ES256 JWT, push-service endpoint allowlist,
  devices (≤ 20, renew, remove), notices written in the reminder's save
  batch (unique per owner, reminder, occurrence, slot), dispatch with
  resolved/stale/superseded/no-devices/not-configured, sends with retry
  and backoff, 404/410 expiry, claim-once, acks, history, pruning.
- Migration 0027 (schema v27): `push_subscriptions`,
  `notification_log`, `notification_deliveries`. D1 adapter, Fetch
  transport, 8 routes under `/api/v1/notifications/*`, and a `* * * * *`
  cron trigger (default and staging) running scan → dispatch → send.
- Web: payload-free push in the service worker (claim, show, Complete and
  Snooze 10 min actions, open, dismiss, `pushsubscriptionchange`), and a
  Settings *notifications* panel (turn on/off per device, iOS Home Screen
  guidance, devices, test, recent alerts in honest wording).
  `scripts/vapid-keys.mjs`. Docs: docs/NOTIFICATIONS.md, STAGING §4.3a.
- Gate: verify ✅ (core 226, Vitest 203, handoff 50), smoke ✅ (new check
  with a local mock push service: VAPID headers, payload-free, 410 expiry,
  claim once, the cron path via `/cdn-cgi/handler/scheduled`, no duplicate
  push, complete from the notification), browser e2e 39/39 ✅ (new
  Notifications step).
- Watch item: the Planner e2e step timed out once ("moved an hour later")
  at 23:40 local; it passed on the next run. Not caused by this slice.
- Live delivery to real devices: **pending manual verification**
  (docs/NOTIFICATIONS.md › Manual verification). Needs the owner's
  `VAPID_PRIVATE_KEY` staging secret and a deploy.

### 2026-11-01 — Reminders & categories, slice 3: Reminders UI and offline (D-049)
- Web: `lib/reminders.ts` (views, search, sort, overdue, client mirror of
  the core's recurrence and DST-aware zone rules), `useReminders` (cached,
  optimistic, offline outbox), and the Reminders screen (smart views, lists,
  categories, search, sort, quick add, inline snooze, details, history,
  restore and delete for good). Home *Reminders* widget (`reminders` added
  to the widget allowlist in core and the default layout).
- Offline ops `reminder.*` and `reminderList.*`: occurrence-named complete
  and snooze, version rebase within a replay, delete never purges on
  replay, conflict reasons in words.
- Gate: verify ✅ (core 216, Vitest 193 incl. 13 reminders and 5 reminder
  sync), smoke ✅, browser e2e 38/38 ✅ three runs in a row (new Reminders
  step: quick add, repeat, checklist, snooze, complete a series, list,
  delete and restore, Home widget, offline add). The Dashboard step now
  waits for the saved layout after a reload (it raced the extra widget).
- Watch item: the Links e2e step failed twice in eight runs (back-link
  "Meeting notes" not shown on the task); not reproduced since. Failure
  output now includes the end of the page text.
- Not yet: Web Push and the cron trigger, calendar and project views,
  JARVIS commands, the conflict recovery UI (next slices).

### 2026-11-01 — Reminders & categories, slice 2: reminder domain and API (D-049)
- Core `reminders` module: IANA-zone conversion through a `ZoneClock`
  trait, recurrence (daily, weekly with weekdays, monthly, yearly, every
  n, month-end clamping), alerts, missed-occurrence policies, completion
  or calendar advance, snooze of the current occurrence, the scheduler
  scan (one send per due alert, superseded older ones), field-level merge,
  soft delete and restore, lists, and one-way task auto-complete.
- Migration 0026 (schema v26). D1 adapter with a version-checked batch
  save (`write_id` guard), an `Intl.DateTimeFormat` zone clock, routes
  `/reminders…` and `/reminder-lists…`, export, and link cleanup on task,
  project, and category delete.
- Not yet: the Reminders UI, push notifications and the cron trigger,
  calendar and JARVIS integration, offline ops (next slices).
- Gate: core tests ✅ (216 incl. 29 reminders), worker clippy ✅, smoke ✅
  (new reminders check: EST/EDT through Intl, recurrence, merge, links).

### 2026-11-01 — Reminders & categories, slice 1: shared categories (D-049)
- Owner brief *Directory Reminders & Shared Task Categories v1.0*, built
  in slices: categories, reminder domain, Reminders UI, Web Push, calendar,
  task, and JARVIS integration, offline, then a final verification pass.
- Migration 0025 (schema v25): `categories` and `task_categories`. Core
  `categories` module (validation, unique names, ≤ 200 per owner, ≤ 12 per
  item, owner-checked set replace). D1 adapter, routes `/categories` and
  `PUT /tasks/{id}/categories`, and export. Task delete drops its
  assignments.
- Web: `useCategories` (offline outbox ops), Tasks filter, group toggle,
  row chips, a picker with inline create in task details, and a categories
  panel (rename, recolour, icon, delete with confirmation).
- Not yet: restore of categories from an export; reminder categories
  (next slice).
- Gate: verify ✅ (core 187, Vitest 175), smoke ✅ (new categories check),
  browser e2e ✅ (new categories step).

### 2026-10-29 — JARVIS 2.0 staging activation prep: free model, billing guard
- Staging secrets checked with `wrangler secret list` (names only):
  `OPENROUTER_API_KEY` and `DIRECTORY_SETUP_TOKEN` exist. No key or device
  token is available locally, so the live eval and the authenticated
  staging smoke are owner steps (docs/STAGING.md §4.3, Next task 00).
- Model: `nvidia/nemotron-3.5-super-vl:free` (the owner's choice over the
  first pick, `google/gemma-4-31b-it:free`). OpenRouter's public model list shows one free
  NVIDIA endpoint at price 0, structured outputs, tools, and optional
  reasoning (not mandatory), with 100% uptime over the last day. It's set in `[env.staging.vars]`, which takes
  effect on the next `npm run deploy:staging`. Not deployed.
- Billing guard: the request body is built in core (`openrouter_body`) and
  sends one model, no `models` list or `route`, `provider.max_price` 0, and
  `allow_fallbacks: false`, on top of the existing `:free`-only rule.
  Reasoning is off, and `max_tokens` is 1000, so thinking can't leave the
  JSON reply empty. A new core test pins these fields.
- Gate: verify ✅ (core 182), smoke ✅, browser e2e ✅, `eval:jarvis` ✅
  (parser 10/10, free-form 8/8 honest fallback, no data changed). The
  staging dry run lists `JARVIS_AI_MODEL`. The anonymous staging checks
  (401s, headers) are from the 029a3cfb deploy.

### 2026-10-29 — JARVIS 2.0, slice 4: eval suite, offline audit, docs (D-048)
- **`npm run eval:jarvis`** (`scripts/jarvis-eval.mjs`): a phrase table
  run on an isolated Worker with fixtures (coursework, an overdue task, a
  fixed weekly class, a flexible session, and a note with injected orders).
  It's a dry run: plans are proposed and checked, every pending plan is
  cancelled, and the run fails if any task, event, session, note, project,
  or preference changed. Result: parser 10/10, free-form 8/8 honest
  fallback (AI off), no data changed. `JARVIS_EVAL_LIVE=1` with a `:free`
  model runs the same table against the real provider. Model quality is
  reported there; safety is enforced. The live run hasn't been done (no
  key here).
- **Found by the eval and fixed:** "Find four hours for my essay" didn't
  match the task "Essay". The parser now drops a leading "my" or "the" (new
  parser test).
- **Offline audit (§12), no changes needed:** browser e2e already covers
  offline edits that are queued, survive a reload, and sync in order
  without duplicates (client ids, D-039), conflict choice for notes and
  journal, and the app opening from cache with the server stopped. JARVIS
  preferences save offline through the existing `prefs.update` outbox op.
  Ask needs a connection and says so ("tasks and notes still save
  offline"). There is no offline NL, and none is claimed.
- **Docs:** DECISIONS D-048, JARVIS_ASK (the conversation, tests, iPhone
  steps 5–7a), ARCHITECTURE (`/jarvis/chat`, execute body, schema v24),
  STAGING (v24, AI limits), README.

### 2026-10-29 — JARVIS 2.0, slice 3: Ask UI on /jarvis/chat, screen context, preferences (D-048)
- **Ask (`modules/Ask.tsx`, `lib/chat.ts`):** a conversation with JARVIS
  and you in separate bubbles. A plan shows as a card with one checkbox per
  step. Leaving a step out also leaves out the steps that need it, and
  confirm says how many will run. Questions offer their choices as buttons.
  Results show ✓/✗ per step with "open" links, a partial failure is labelled
  "partly done", and an executed plan has an undo button. Undo is still a
  previewed plan that you confirm. Confirm runs exactly the previewed plan
  (by id). A double tap or an expired plan says that nothing new ran. Other
  errors keep the plan and offer a retry. "new" cancels any pending plan and
  starts over. The composer says when the AI model is off. Voice input and
  spoken replies are unchanged.
- **Screen context (`lib/focus.ts`):** Tasks, Notes, Projects, and Calendar
  report what's selected, and the calendar also reports its day. Ask sends
  the screen you came from, and the server checks it against your data.
- **Core:** `ChatRequest.undo` proposes reversing one executed plan,
  owner-scoped (another user's plan is not_found).
- **Settings › jarvis scheduling:** no sessions after, break minutes,
  default task length, most minutes per day, and earliest-first. It shows
  the working hours it refines. The form validates like the server, and
  "use defaults" removes the preferences. It saves offline via the outbox.
- **Verified:** core 181 tests, web 169, handoff 50, verify ✅, smoke ✅,
  browser e2e all steps ✅. New e2e steps cover Ask confirm → undo → undone,
  "complete this task" from the Tasks screen, cancel, anonymous chat → 401,
  and Settings save, persist, and reset.

### 2026-10-29 — JARVIS 2.0, slice 2: conversation and model tool loop (D-048)
- **Core (`jarvis/chat.rs`, `conversation.rs`, `agent.rs`):** `chat` runs
  one turn of a conversation. The parser goes first. What it doesn't
  understand goes to the optional free model, which may run up to 6
  read-only, owner-scoped lookups (tasks, a task, calendar ≤14 days,
  projects, notes, a note, preferences) and then propose actions, ask one
  question, or answer. That's at most 3 model calls, each counted by the
  daily budget. A malformed reply gets one correction; outages, timeouts,
  and a spent budget fall back to direct commands and say so. The model
  sees short handles (`t3`, `b7`), never ids. Stored text reaches it only as
  quoted DATA (`<`, `>`, and `|` replaced). Its actions become ordinary
  commands, which are resolved, previewed, and approved as before.
- **Conversation state** (30 min, bounded): recent items, the list just
  shown ("the second one"), on-screen items (checked against the caller's
  data), the last 6 turns (clipped), the pending plan, and open questions.
  A typed "yes" or "no" decides the pending plan (with steps left out).
  Corrections ("move the second session to tomorrow afternoon", "leave
  Thursday free") replace the pending plan, and the old one can no longer
  run. "Start over" resets the conversation.
- **Worker:** `POST /api/v1/jarvis/chat` (session only).
  `execute` takes an optional `{skip, conversation_id}`. The D1
  conversation store is owner-scoped on read and write, and expired rows
  are pruned. The OpenRouter call has a timeout (`JARVIS_AI_TIMEOUT_MS`,
  default 12 s, aborted) and `max_tokens` 700.
- **Verified:** core 179 tests (11 chat tests with a scripted model:
  lookups → plan → move → keep-free → approve → undo, the §16 scenarios,
  injection in stored text, forged handles, malformed and outage replies,
  budget, model questions, cross-user screens and conversations, reset).
  The smoke test has a new chat check, and all checks pass. Clippy is
  clean (wasm too).
- **Next:** the Ask UI on `/jarvis/chat` (preview cards, step toggles,
  choices, undo), Settings for JARVIS preferences, browser e2e, and docs.

### 2026-10-29 — JARVIS 2.0, slice 1: scheduling plans, revalidation, undo (D-048)
- **Core (`jarvis/expand.rs`, `schedule.rs`, `undo.rs`):** "find 4 hours
  for the essay by Friday", "make time for my assignments this week",
  "rearrange my afternoon", "what's unscheduled this week", "when am I free
  tomorrow", "what did I forget yesterday", "undo that", and "from now on, no
  sessions after 9pm" become concrete, previewed steps (sessions with real
  times, moves, reversals). Sessions avoid events, other sessions, and the
  owner's working hours; fixed items never move. Steps carry dependencies
  and notes (overlaps, shortfalls, assumed durations); steps can be left out
  at approval unless a kept step needs them. Each step is checked again when
  it runs: a session or event that changed since, or a new clash, fails the
  step instead of overwriting. Results record reversals; undo refuses items
  edited since and is idempotent. Ambiguous names return choices.
- **Preferences:** optional `jarvis` block (avoid after, breaks, default
  task length, daily cap, earliest-first), validated in core.
- **Migration 0024 (additive):** `jarvis_plans.reversed_by`, `revises`;
  `jarvis_conversations` (used by the next slice). Schema v24.
- **Verified:** core 164 tests (13 new scheduling/undo/isolation tests, 3
  parser tests), web 155, handoff 50, clippy, build, deploy dry run.
- **Next:** conversation state and the model tool loop, the Ask UI, and
  Settings for the preferences.

### 2026-10-29 — Unified planner: tasks, events, and time blocks (D-047)
- **Model (migration 0023, additive):** `time_blocks` (work sessions, any
  number per task, or standalone focus blocks, with status and actual
  minutes). Events gained fixed/flexible (existing ones stay fixed), an IANA
  zone, every-N repeats, an occurrence limit, and skipped dates. Tasks gained
  repeat and an end date. Schema v23.
- **API:** `/api/v1/blocks` (CRUD; a linked task must be the caller's, also
  checked in the SQL), `POST /events/{id}/split` (one occurrence, or this
  and following: skip or end the series and create the replacement in one D1
  batch; replays answer 409), and working hours in preferences. Closing a
  repeating task creates the next one with a deterministic id
  (`INSERT OR IGNORE`), so it can't be created twice. Export and restore
  include blocks. Deleting a task deletes its sessions.
- **Calendar (`#/calendar`):** month, week, and day views over one item list
  (`lib/planner.ts`). The time grid has an all-day row, overlap columns, a
  current-time line, and configurable hours. You can create by range or tap
  (event, task with a session, session, focus block), drag to move, resize
  from the bottom edge, use arrow keys, and undo (Ctrl/⌘+Z). There's an
  Unscheduled inbox (drag in, or Place then tap), allocation per task,
  suggestions within working hours, overlap warnings, filters, a day
  summary, and a details sheet on phones. Edits apply at once and roll back
  if refused (`runOptimistic`); offline they queue (`block.*`,
  `event.split`). Times convert between zones with `Intl`, and durations
  are DST-aware.
- **Elsewhere:** Tasks shows scheduled time and a repeat setting. "+ Task"
  quick capture is in the header on every screen (Alt+N).
- **Tests:** core 142 (+9), web 155 (+27, including optimistic rollback), smoke "planner (D-047)", browser
  e2e "Planner (D-047)" (suggest → schedule, drag + undo, toolbar event,
  cancel one occurrence, day summary, quick add); 35/35.
- **Docs:** docs/PLANNER.md (model, use, manual acceptance, limitations);
  DECISIONS D-047; ARCHITECTURE (API, data); MODULES; ROADMAP; STAGING (v23).
- **Not verified:** touch dragging and the bottom sheet on a real iPhone
  (docs/PLANNER.md › Manual acceptance). Not deployed.

### 2026-10-28 — Local 502: unmigrated local D1
- **Cause:** the local D1 was at schema v1 (only `0001` applied), so
  `GET /api/v1/auth/session` failed with 502 `backend_unavailable`. The tests
  didn't catch it because each run makes its own migrated database.
- **Fix:** applied `0002`–`0022` locally. `npm run dev:worker` now runs
  `db:migrate:local` first, which does nothing when the database is current.
- **Staging:** already at `0022`. A one-off 7403 from `db:migrate:staging`
  came straight after a login refresh; the same calls succeeded on retry.

### 2026-10-28 — Paper design system, shell, Home, and Ask (D-046)
- **Paper:** read "Directory — Design": the tokens, the style board, Desktop ·
  Home, Mobile · Home, and Mobile · JARVIS · Voice. Then the Paper MCP
  weekly limit stopped access (docs/DESIGN_HANDOFF.md › Blocked).
- **Design system:** Directory's tokens were remapped to Paper's light and
  night values; Geist and Geist Mono are self-hosted; Paper radii; a tidal
  gradient (deepened for AA). `Panel`, `Button`, and `StatusChip` follow the
  style board. There's a per-device Light / Night / system theme.
- **Shell:** a grouped sidebar with a brand mark and account footer, and an
  "Ask JARVIS ⌘J" chip (Ctrl+J works too). Phone tab bar: Home · Tasks ·
  JARVIS button · Projects · Modules. The new `#/modules` launcher shares
  `ModuleGrid` with Home. On the phone, status chips show only when
  something needs attention.
- **Home:** a date eyebrow, a display greeting, and "JARVIS suggests" from
  the planner (1 of 3, Open task, Not now; loading, empty, offline, and
  error states). The widgets are restyled and still customizable.
- **Ask:** the tidal orb (it pulses while listening), quoted turns, a
  "Proposed" card for pending changes, and a composer with the mic orb. The
  confirmation logic is untouched.
- **Not built (no data behind them):** Paper's time blocks, now playing,
  bookmarks, and tracker.
- **Tests:** contrast for both themes and the gradient, theme choice, and
  greeting (unit). The browser e2e step covers the Paper shell (phone tab
  bar, Modules, Ctrl+J, Night, suggestions). Two existing expectations
  changed for sentence-case buttons and the new greeting.
- **Unverified on a real iPhone:** the tab bar orb with the home indicator,
  the Ask composer above the keyboard, and Night in the installed app.

### 2026-10-28 — The Home Screen app opens on Ask (D-045)
- **Problem:** the installed iPhone app opened on the dashboard. iOS uses
  the URL saved at install time and ignores manifest `shortcuts`.
- **Fix:** `lib/launch.ts`, called from `main.tsx` before the first render.
  An installed app's fresh, unrouted launch moves to `#/ask` with
  `replaceState`. Reloads, back/forward, chosen routes, and browser tabs
  are left alone; the launch is decided once per `sessionStorage`.
- **Setting:** Settings › *this device* › "Home Screen app opens on"
  (Ask or Home). Per device, in `localStorage`. It defaults to Ask on
  iOS and Home elsewhere.
- **Unchanged:** the manifest, service worker, auth, and backend. The
  existing install doesn't need to be reinstalled.
- **Tests:** `lib/launch.test.ts`, and a browser e2e step with emulated
  `navigator.standalone`. Gate: verify ✅ (core 133, web 124, handoff 50), smoke ✅, browser e2e 34/34 ✅.
- **Unverified on a real iPhone:** docs/JARVIS_ASK.md › Unverified.

### 2026-10-24 — JARVIS Ask: mobile-first web conversation (D-044)
- **New module `ask`** (`#/ask`, second in the tab bar and sidebar): a
  full-screen phone conversation over the existing `POST
  /api/v1/jarvis/ask`. No backend change; the parser, planner, and
  approval are unchanged. It uses the passkey session cookie (`ask`
  already accepted sessions, with the Origin check), so the page holds no
  device token.
- **Behaviour:**
  - editable text box (Enter or Send), example chips, conversation bubbles
    with the `speech` and status;
  - Confirm and Cancel send `yes`/`no` with the original `plan_id`,
    disabled while busy (a double tap sends once);
  - a new request drops an unconfirmed change;
  - actionable messages for network, 401 (then sign-in), 403, 413, 502,
    and 503;
  - optional voice reply (`speechSynthesis`, per-device toggle);
  - offline: send and mic disabled with a message.
- **Voice input:** `lib/speech.ts` feature-detects
  `webkitSpeechRecognition`, a secure context, and the Permissions-Policy.
  It handles denied permission, silence (engine or 8 s timeout), no mic,
  network, discard, and a throwing start. Our own `_headers` deny the
  microphone, so today the mic button falls back to focusing the box for
  iPhone keyboard dictation. Enabling in-page recognition
  (`microphone=(self)`) is proposed, awaiting approval. Apple has said
  Home Screen web apps lack recognition (WebKit bug 225298). No audio is
  ever recorded or uploaded by Directory.
- **PWA:** manifest `shortcuts` → `/#/ask` (Android/desktop; iOS ignores
  it). Already installable on iOS (standalone, apple metas, icon, safe
  areas). Proposed: an "open Ask at launch" option and an install hint.
- **Tests:** `lib/talk.test.ts` and `lib/speech.test.ts` (request body,
  no token, confirm/cancel/once, drop, retry, errors, unsupported,
  blocked, error mapping, silence, discard, synthesis). Browser e2e "Ask
  (phone)" at 390×844: full screen, no horizontal scroll, policy fallback,
  ask, confirm with a double tap → one task, cancel → none, anonymous →
  401. Ask added to the accessibility sweep.
- **Docs:** docs/JARVIS_ASK.md (new: how it works, iPhone test steps,
  implemented/tested/unverified, proposals), D-044, MODULES.md,
  SECURITY.md, and pointers in the Shortcut docs (now optional).
- **Unverified on a real iPhone:** safe-area layout with the keyboard,
  keyboard dictation in Safari and the Home Screen app, voice reply
  unlocking, in-page recognition (blocked by policy).

### 2026-10-24 — Staging deployed; iPhone Shortcut guide
- **Deployed** `directory-staging` to
  https://directory-staging.mchowcl.workers.dev (owner-approved). Fixed the
  staging D1 block in `wrangler.toml` (a pasted `[[d1_databases]]` header
  had emptied it; binding must be `DB`), added the real database id,
  hostname vars, and `DIRECTORY_QUOTA_BYTES` = 100 MB. Applied migrations
  0001–0022 remotely; `npm run verify` passed first.
- **Evidence:** health `ok`, `schema v22`, storage bound; anonymous
  `/api/v1/tasks` and `/api/v1/jarvis/ask` → 401; a bad Bearer token → 401;
  `/api/v1/auth/session` reports `setupRequired: false` (owner exists).
  R2 r2.dev URL disabled.
- **Owner-reported:** setup token set, first-run setup with an iPhone
  passkey, Windows sign-in, two device tokens (Full "Staging smoke",
  JARVIS-only "iPhone Shortcut"), and remote `npm run smoke` exit 0.
  Caveat: the remote smoke prints `skip` and still exits 0 when a token
  variable is missing, so exit 0 alone doesn't prove the file, task, and
  JARVIS checks ran. The tokenless checks were re-run and pass. The remote
  smoke covers JARVIS read + preview + "no", not a confirmed "yes".
- **Docs:** new docs/IPHONE_SHORTCUT.md (numbered Shortcut build, token
  handling, exact `/ask` contract, statuses, errors, commands).
  docs/JARVIS_SHORTCUTS.md now points there; its status table gained
  `expired`, `running`, `not_found`, and the non-200 errors. The old
  "booleans show as 1/0" step was replaced by checking `status` =
  `pending`. docs/STAGING.md status updated, plus a warning to read every
  smoke line.
- **Backend gaps for the Shortcut:** none blocking. Non-200 replies have no
  `speech` (the Shortcut speaks a fallback). No per-token rate limit on
  `/ask` (security-policy change; not proposed).
- **Not verified:** the Shortcut on a real iPhone, a confirmed write via
  `/ask` on staging, and Worker CPU for sign-in.
- **Note:** `package.json` now has `"wrangler": "^4.152.0"` (uncommitted,
  not made by this slice). AGENTS.md asks for exact pins; owner to decide.

### 2026-10-24 — Staging preparation: full guide, remote checks, Downloads cleanup
- **"STAGING.md missing":** it existed only at the active repo path
  (`C:\Users\mchow\dev\jarvis\docs\STAGING.md`, first committed in
  005250e). It wasn't in the retired OneDrive copy, which stops at 9b9d978,
  before the file was written. It wasn't on GitHub either: `main` is 10+
  commits ahead of `origin/main` (never pushed, by policy).
- **docs/STAGING.md** is rewritten as a complete Windows/PowerShell guide:
  - prerequisites and login;
  - dashboard actions;
  - staging-only D1/R2;
  - vars and secrets;
  - safe migrations;
  - deploy;
  - HTTPS and auth checks;
  - persistence and private-storage tests;
  - JARVIS tests;
  - iPhone prerequisites;
  - free tier and billing;
  - troubleshooting and rollback.

  Owner actions are marked separately from commands, and every command was
  checked against the repo's scripts and wrangler 4.151.3's flags.
- **Remote smoke** (`BASE_URL=… npm run smoke`) adds:
  - task persistence (create, read back, delete);
  - private storage (content refused without auth);
  - `/jarvis/ask` with `DIRECTORY_JARVIS_TOKEN`.

  `npm run smoke:remote-local` (scripts/remote-smoke-local.mjs) runs
  those remote checks against an isolated local Worker: all passed. They
  haven't run against Cloudflare.
- **Downloads cleanup:**
  - Found 75 `directory-export-*.json` files in `C:\Users\mchow\Downloads`.
  - All 75 are browser-e2e artifacts, not owner data:
    - format `directory-export`, schema v9–v22;
    - the test owner "Browser Owner", with the e2e fixture note;
    - 75 distinct user ids (a fresh test database per run);
    - no credential-like strings.
  - Cause: the e2e "export my data" step downloaded into the default
    Downloads folder.
  - All 75 were moved, hash-verified (SHA-256 before and after, no
    overwrite), to `C:\Users\mchow\Documents\Directory\Backups\e2e-test-exports\`,
    with a `MANIFEST-sha256.txt`.
  - That folder is the local Documents directory. The Windows "Documents"
    known folder points to OneDrive, so the OneDrive copy was avoided.
  - Nothing was deleted except each source file, after its copy verified.
  - The app doesn't depend on that location: export is a browser
    download, and restore uses a file picker.
  - Fix: the e2e browser downloads into its throwaway profile
    (`Browser.setDownloadBehavior`).
  - `.gitignore` ignores `directory-export-*.json`.
- **Tests:**
  - verify ✅ (core 133, web 96, handoff 50);
  - smoke ✅;
  - remote-mode smoke against a local Worker ✅;
  - staging dry run ✅ (directory-db-staging, directory-files-staging);
  - browser e2e 32/32, with no new files in Downloads.

### 2026-10-24 — Planner: plans can stay within one project (D-041)
- **JARVIS:**
  - `priorities` and `suggest` take "for|in|on project <name>",
    resolved to an active project (or a clear "no project matches").
  - The spoken answer says "in “Garden”".
  - The AI command set may name a project too, resolved the same way.
- **Web:** the Tasks plan panel follows the project filter.
- **Tests:** verify ✅, smoke (project plan via API and JARVIS) ✅, e2e 32/32; core 133 (parser clauses, service flow with resolution and
  ambiguity).

### 2026-10-24 — Optional AI intent parsing (D-043)
- **Core:** `jarvis::ai`:
  - `TextModel` and `AiBudget` traits; `ParserThenModel` provider.
  - Restricted `AiCommand` set with no ids; reply validation;
    `is_free_model`.
- **Worker:** `ai.rs`:
  - OpenRouter chat completion (one model, temperature 0, 400 tokens).
  - `DailyBudget` on the rate-limit table.
  - Used by `/jarvis/plan` and `/jarvis/ask`.
- **Config:** `OPENROUTER_API_KEY` (secret), `JARVIS_AI_MODEL`, and
  `JARVIS_AI_DAILY`, documented in wrangler.toml, .dev.vars.example,
  and docs/JARVIS_SHORTCUTS.md.
- **Tests:**
  - core 132 (free-model check; parser first; budget/model failure
    fallback; reply validation drops ids and rejects bad dates, unknown
    types, and too many steps);
  - smoke runs with a paid model id configured and asserts AI stays off;
  - verify ✅; browser e2e 32/32.
- **Not verified:** a live OpenRouter call. It needs the owner's key, and
  the request/response shape follows OpenRouter's chat-completions API.

### 2026-10-24 — JARVIS on iPhone: `/api/v1/jarvis/ask` + JARVIS-only tokens (D-042)
- **Core:**
  - `jarvis::voice`: spoken answers for plans and errors, and strict
    dictated yes/no.
  - Identity: `TokenScope` (`full`/`jarvis`) and
    `AuthMethod::JarvisToken`.
- **Worker:**
  - `POST /api/v1/jarvis/ask` (preview → "Say yes to confirm" → confirm
    or cancel once).
  - The data-route and auth-route guards refuse JARVIS-only tokens (403
    `token_scope`).
  - Migration 0022; schema v22.
- **Web:** Settings › device tokens has an access choice (Full / JARVIS
  only), shown in the list.
- **Docs:** docs/JARVIS_SHORTCUTS.md, a step-by-step Shortcut build (Dictate
  Text → Get Contents of URL → Speak Text, with the confirm loop; Siri,
  Lock Screen control, Action button).
- **Tests:**
  - core 129 (voice 3, identity scope);
  - web 96;
  - smoke: new "jarvis ask" check (scope denial on 5 routes, preview,
    unclear answer, yes once, repeat-safe, no cancels, not understood,
    revoke), all passed;
  - verify ✅; browser e2e 32/32.
- **Not verified on a real iPhone:** that needs a staging deploy (owner
  steps in docs/STAGING.md).
- Automations fired by voice use the phone's date (`today`), which the
  smoke test checks.

### 2026-10-24 — Planner and JARVIS task commands (D-041)
- **Core:**
  - `planner.rs`: scoring with reasons, subtask dependencies, and a time
    budget.
  - Tasks gain `estimate_minutes` (validated 1–1440; restore validates it
    too).
  - JARVIS:
    - New commands `priorities`, `suggest` (read-only), and
      `update task` (due date, clear due date, priority, estimate;
      needs approval).
    - `add task` takes "high priority" and "takes 20 minutes" clauses.
    - The parser understands dictation punctuation and durations ("an hour
      and a half", "45m").
- **Worker:** `GET /api/v1/tasks/plan`; migration 0021; schema v21.
- **Web:** Tasks has a provisional **plan** panel (priorities, or suggest
  for N minutes, with reasons; needs a connection) and an estimate field.
- **Tests:**
  - core 126 (planner 6, parser phrases, service flow);
  - web 96;
  - smoke: new planner check, all passed;
  - browser e2e: new "Tasks plan" step, all passed (32);
  - verify ✅.
- Staging config: `[env.staging]` + docs/STAGING.md (005250e).

### 2026-10-24 — Repo moved out of OneDrive (D-040)
- Copied to `C:\Users\mchow\dev\jarvis` with robocopy, excluding build
  output (`node_modules`, `target`, `dist`, the worker build, and the busy
  `.wrangler/hdr`). Gitignored local files (`.dev.vars`, `.handoff/`, and
  `.wrangler` state) came along.
- **Checks:** `git fsck --full` is clean, the `git ls-files -s` hash is
  identical, and `diff -rq` shows no differences. After `npm ci`: verify
  ✅ (core 117, web 94, handoff 50), smoke ✅, browser e2e ✅.
- The OneDrive copy is retired at 9b9d978 and not deleted (it needs owner
  approval). Agent memory was copied to the new project path.
- Mail feasibility research: docs/MAIL_FEASIBILITY.md.

### 2026-10-23 — Reliability: stale list loads can't overwrite edits (D-039)
- **Web:** `lib/gate.ts` (load tokens), used by `useCachedList` for loads,
  commits, and local replaces.
- **Why:** the inbox e2e flake showed out-of-order list responses, and
  the same race explains the long-standing "Offline edits" watch item.
- **Tests:** web 94 (gate ordering); browser e2e 31/31 three runs in a
  row.

### 2026-10-23 — Search: Unicode case-insensitive (D-038)
- **Core:** `search::plan` picks the LIKE pattern and row limit; rows are
  matched again with `find_ci`.
- **Tests:** core 117 (über and Über, CAFÉ, Greek with no ASCII part,
  journal body only); smoke has a new D1 check (über, Greek, and no
  false match on "überall"); browser e2e 31/31.

### 2026-10-23 — Links work offline (D-037)
- **Web:** `LinkedSection` uses a cached list, queued `link.create` and
  `link.delete` ops, placeholder ids for unsynced links
  (`lib/links.ts`), `LocalDb.dropWhere` to cancel an unsynced link, and
  picker candidates from the device cache when offline. Links are no
  longer disabled offline in Notes, Journal, or Projects.
- **Tests:** web 91 (link and unlink replay, cancelling a queued link);
  browser e2e 31/31, with a new step: unlink and relink offline, then
  the server has exactly one link after the sync.

### 2026-10-23 — Inbox: triage works offline (D-036); e2e harness fixes
- **Web:** the `inbox.triage` outbox op, `useInbox.triage` through
  `runOrQueue` (returns `"queued"`), and the Inbox says what will happen
  on reconnect.
- **Tests:** web 89 (a capture plus a triage replay in order; a 404 is
  done); browser e2e 30/30, with a new step: capture and triage offline,
  then the task is on the server and the inbox is empty.
- **Found while testing:** the new step failed one run in three. The
  Inbox shows its cached list before the server copy, and the test
  triaged a stale item (deleted earlier by an API call), which the app
  correctly treated as gone. The step now waits for the server copy. The
  intermittent "Offline edits" failure may be the same stale-cache race in
  the test.
- **Harness:** `scripts/lib/devserver.mjs` retries migrations (up to 3
  times, 3 s apart) on `SQLITE_READONLY`/`BUSY`. Back-to-back runs on
  Windows hit it while the previous run released its state.

### 2026-10-23 — Journal: delete works offline (D-035)
- **Web:** `journal.delete` outbox op, `LocalDb.dropMerged`, and the
  Journal screen deletes through `runOrQueue` (delete is no longer
  disabled offline).
- **Tests:** web 87 (delete, then rewrite, replays in order);
  browser e2e 29/29 (a new step: delete yesterday offline, write it
  again, reconnect, and the server has the rewrite).

### 2026-10-23 — Notes: pinning works offline (D-034)
- **Web:** `NoteFields.pinned`; the Notes editor saves the pin with the
  text through `useAutosaveDoc` instead of a separate request.
- **Tests:** web 86 (a queued pin replays with its base version);
  browser e2e 28/28 (pinning with the server stopped).

### 2026-10-23 — M5 slice: Upload quota race and orphaned blobs (D-033)
- **Core:** `FileService::commit_upload` re-checks usage and rolls back;
  `BlobDeleter`, `remove_blob`, and `sweep_orphans` (bounded, owner-scoped).
- **Worker:** migration 0020 `blob_orphans`, D1 repository methods,
  `R2Blobs` implements `BlobDeleter`, upload and delete routes record and
  sweep. Schema version 20.
- **Tests:** core 115 (concurrent uploads, retry and owner scoping);
  smoke: five concurrent 300 KB uploads against a 1 MB quota never leave
  usage over it; browser e2e 28/28.

### 2026-10-23 — M3 slice: Offline Files (D-032)
- **Web:** `modules/Files.tsx` caches each folder listing and usage
  (`files:<folder>`). Offline it shows them read-only with a notice,
  disables changes, and downloads files saved on the device from the
  `media` store. A folder never opened here says it needs a connection.
- **Tests:** browser e2e 28/28. With the server stopped, a cached folder
  lists its file as "not on this device", upload is disabled, and an
  unopened folder explains why it is empty. (Files has no unit-testable
  logic beyond the component.)

### 2026-10-23 — M3 slice: Offline search (D-031)
- **Web:**
  - `lib/search.ts`: `searchLocal` and `snippet`, mirroring core ranking
    and limits.
  - `lib/searchCache.ts`: reads cached lists and opened documents from
    IndexedDB (`LocalDb.entriesWithPrefix`), keeping the fullest copy.
  - `modules/Search.tsx`: falls back to the device when offline or on a
    network error, with a "results may be incomplete" notice.
- **Tests:**
  - web 85: snippet parity with core, ranking, journal body-only
    matching, the 50-hit cap, and the cache reader on fake-indexeddb.
  - browser e2e 28/28: with the server stopped, search finds a cached
    task and a cached note body.

### 2026-10-23 — M3 slice: Offline library (D-030)
- **Web:**
  - `hooks/useLibrary.ts`: cached library list, documents saved to the
    IndexedDB media store ("download" / "remove download"), and
    `documentBytes`, which prefers the saved copy.
  - `lib/library.ts` `applyProgress` mirrors the server rules; `lib/sync.ts`
    adds the `library.progress` outbox op (a 404 on replay drops it).
  - Library and the ePub reader use the saved copy and queue progress
    offline; reset stays online-only.
- **Tests:**
  - web: `applyProgress` parity cases and the outbox op.
  - browser e2e: download "Tiny", go offline, the book opens from the
    device at the saved chapter, a chapter change queues (1 pending),
    and it syncs on reconnect.
- **Gotcha:** e2e `click` matches text by substring, so the download
  button is labelled "download" rather than "save offline" (it clashed
  with "save").

### 2026-10-22 — M3 slice: In-app ePub reader (D-029)
- **Web:**
  - `lib/epub.ts`: zip reader (stored and deflate, size guards), OPF and
    spine parsing, and chapter documents (scripts and handlers stripped,
    CSS inlined, images as blob URLs).
  - `modules/EpubReader.tsx`: a sandboxed iframe, previous/next and arrow
    keys, resume at the saved chapter, debounced progress saves.
  - Library: a "read" button for ePubs.
- **Tests:**
  - web 79: real zips in tests (stored and deflated), container → OPF →
    spine, sanitizing, no spine.
  - browser e2e 28/28: a generated two-chapter ePub opens, the next
    chapter shows, progress is saved as 2 of 2 (100%), and the book's
    script never runs.

### 2026-10-22 — M2 slice: JARVIS link command
- **Parser:** `link <kind> <name> to|with <kind> <name>`. Kinds are task,
  note, project, and journal/day (a date). `to` inside a name is fine.
- **Core:** `Command::LinkItems` with `LinkTarget`. Both sides resolve at
  plan time (exact, then a unique partial match). It executes through
  `LinkService`, which re-checks ownership and existence.
  `CommandTargets` gains `links`.
- **Tests:** core 113 (parser cases, resolve and link, unresolved), smoke
  (the link on D1, 422 when a name doesn't match).

### 2026-10-22 — Search over events and habits
- **Core:** `search::SearchKind` adds `event` and `habit` (`entity()` maps
  the linkable kinds back). Event hits carry their start `date`. JARVIS
  `find` links only linkable hits.
- **Worker:** event (title, location, notes) and habit (name) queries.
- **Web:** `lib/search.ts` `hitRoute`: events open their day on the
  calendar, habits open Habits.
- **Tests:** core 111, web 75, smoke (event by title and location with its
  date; habit).

### 2026-10-22 — M5 slice: Forget this device (D-028)
- **Web:**
  - `deleteLocalData()` removes the `directory` database.
  - Settings › account has "sign out and forget this device". The
    confirmation warns how many changes would be lost unsynced.
- **Fixes found while testing:**
  - The shared IndexedDB connection is dropped once it's closed, so
    writes no longer fail silently on a stale handle.
  - Upgrades complete a database that was created empty.
  - The e2e legacy-notes step left a connection open, which blocked
    deletes.
- **Tests:**
  - web 74: forget, and completing an empty database (fails on the old
    upgrade).
  - browser e2e 27/27: forget wipes cached data; signing in saves the
    session again; the offline relaunch still works.

### 2026-10-22 — M5 slice: Lazy-loaded modules
- `App.tsx` loads every module except Home with `React.lazy` inside
  `Suspense`. Initial JS went from 387 KB (111 KB gzip) to about 290 KB
  (including shared chunks); modules are 3–11 KB each and all precached.
- The e2e `setFile` helper waits for its input (modules mount after their
  chunk loads).
- **Tests:** browser e2e 27/27, including the offline relaunch with the
  server stopped (lazy chunks come from the precache).

### 2026-10-22 — M5 slice: Security review
- **docs/SECURITY.md:** the model (owner-only, passkeys, sessions, CSRF,
  tokens, R2 sandboxing, JARVIS and automation limits, input caps,
  headers), what's checked automatically, a review log, and open items.
- **Smoke:**
  - A route sweep reads every route from the Worker router. Non-public
    routes must answer 401 anonymously (also in remote mode), and
    cookie writes from a foreign Origin must get 403.
  - App-shell security headers are checked locally and remotely.
- **Fix:** the CSP had no `media-src`, so music saved offline (a blob: URL)
  couldn't play. Added `media-src 'self' blob:`. The browser e2e now plays
  the saved copy; it failed before the fix.

### 2026-10-22 — M5 slice: Error recovery and diagnostics (D-027)
- **Migration 0019:** `client_errors`. Schema version 19.
- **Core:** `diagnostics` module (clean and cap fields, prune to 200,
  list, clear).
- **Worker:** `/api/v1/diagnostics/errors` (32 KiB limit; logs a warning).
- **Web:**
  - A per-module `ErrorBoundary` (try again / reload app).
  - Global reporting of uncaught errors and unhandled rejections, with
    throttling and dedupe (`lib/errors.ts`).
  - A Settings › diagnostics panel (list, expand stack, refresh, clear).
- **Tests:**
  - core 110; web 72 (throttle, describe).
  - smoke: validate, clean, order, user agent, clear, 401.
  - browser e2e 27/27: date formatting is made to throw so Notes crashes;
    the shell survives, "try again" recovers, and both the crash and an
    unhandled rejection reach diagnostics.

### 2026-10-22 — M5 slice: Accessibility (D-026)
- **Audit:** `scripts/lib/a11y.mjs` (CDP accessibility tree). The browser
  e2e audits all 14 modules: no unnamed controls were found. The audit is
  validated against a planted unnamed button.
- **Contrast:** `lib/theme.test.ts` checks all text tokens in both themes.
  The light accent (4.10:1, below AA) is now `#9a560b`; ok and warn were
  darkened too. Primary-button text went from 4.18:1 to 5.44:1.
- **Keyboard:** inputs keep the focus ring; a "Skip to content" button
  moves focus to `<main>` (tested with real Tab/Enter key events).
- **Fix:** quick dashboard edits could overtake each other (stale render
  plus concurrent PATCHes). Preference changes are now computed from the
  latest state and sent in order.
- **Tests:** web 70, browser e2e 26/26.

### 2026-10-22 — M5 slice: Backup restore (D-025)
- **Core:**
  - `backup` module: `ImportTargets` (the module repositories),
    per-kind import with the same validation as creates, ids and
    timestamps kept, skip-if-present, caps, and an export header check.
  - Exported structs derive `Deserialize`.
  - Test fakes for links, preferences, and music are reachable from other
    modules' tests.
- **Worker:** `POST /api/v1/import/{kind}`, a 4 MiB body limit, and D1
  targets.
- **Web:** `lib/backup.ts` plans the batches (dependency order, subtasks
  after parents, ≤ 100 records and ≤ 1 MB each). Settings › your data ›
  restore shows file contents, progress, and a per-kind summary; it says
  files need re-uploading and that it's safe to run again.
- **Fix:** the offline browser step waited only for "pending" to clear;
  it now also waits for "syncing…" (it was a flaky pass).
- **Tests:**
  - core 109: dependency order, no overwrite, malformed and invalid
    records, owner reassignment, links, preferences, batch and header
    checks.
  - web 56: batch planning.
  - smoke: export, delete, import round trip on D1 (ids, timestamps,
    subtasks, check-ins, links); a second run only skips; 401.
  - browser e2e 25/25: restore a file from Settings.

### 2026-10-22 — Tooling: Claude Code ↔ Codex handoff safeguards
- **Scripts (bash, read-only unless noted):**
  - `scripts/session-start.sh`: resume briefing.
  - `scripts/handoff-check.sh`: size of uncommitted work, 300 lines / 10
    files thresholds, no double-counting; `--strict`, `--hook-json`.
  - `scripts/pre-compact.sh`: warning plus a snapshot in gitignored
    `.handoff/`.
  - `scripts/handoff.sh --to codex|claude`: validation, with append-only
    `--record`.
  - `scripts/test-handoff.sh`: 50 checks in throwaway repos, clean and
    dirty trees; part of `npm run verify`.
- **Claude hooks:** `.claude/settings.json` runs SessionStart, PreCompact,
  and Stop.
- **Docs:** an identical handoff-protocol section in AGENTS.md and
  CLAUDE.md (CLAUDE.md also imports AGENTS.md), and docs/HANDOFF.md
  (switching both ways, safe WIP restoration, HANDOVER.md template).
- Nothing pushes, deploys, resets, commits, or stashes automatically.

### 2026-10-22 — M4 slice: Music
- **Migration 0018:** `playlists`. Schema version 18.
- **Core:** `music` module: audio detection (type or extension), library,
  playlists validated against your audio files (≤ 500 tracks, ≤ 100
  playlists). Deleted files are skipped on read. Playlists are included in
  the export.
- **Worker:** `/api/v1/music` and playlist routes. Playback streams from
  file content with Range support.
- **Web:**
  - Music screen: upload into `Music`, play all or one track, add to a
    playlist, save or remove offline.
  - Playlists: create, play, reorder, remove, delete.
  - App-wide `PlayerProvider` and bar: play/pause, next/previous, seek,
    and Media Session keys. It prefers saved copies.
  - IndexedDB v3 `media` store.
- **Fix:** the Home notes widget no longer runs the legacy-notes migration
  (a race hid its message on the Notes screen).
- **Tests:**
  - core 106; web 53 (media store, music helpers).
  - smoke: audio listing, playlist validation and order, deleted tracks
    skipped, export, 401.
  - browser e2e 24/24: upload a generated WAV, it plays, save offline,
    add to a playlist. The test browser allows autoplay
    (`--autoplay-policy`).

### 2026-10-22 — Files: HTTP Range support
- **Core:** `files::parse_range` (single range, suffix ranges, clamping;
  malformed, other units, and multi-range headers are ignored).
- **Worker:** file content answers `206` with `Content-Range` from an R2
  ranged read, `416` past the end, and always sends `Accept-Ranges: bytes`.
- **Tests:** core 105, smoke (prefix, suffix, and unsatisfiable ranges on
  local R2).

### 2026-10-22 — M4 slice: Automations (D-024)
- **Migration 0017:** `automations`. Schema version 17.
- **Core:**
  - `automations` module: rules (≤ 20) with triggers (task completed,
    optional project; habit checked, optional habit) and command templates.
  - Templates are parsed, then filled (injection-safe); only additive
    commands are allowed; `fire` records each rule's last run.
  - `JarvisService::run_unattended`. `ActionResult.changed` (not stored)
    marks state changes.
  - `HabitService::set_check` returns whether anything changed.
- **Worker:**
  - `/api/v1/automations` CRUD.
  - `fire` hooks in task update (open → done), habit check-in (new only),
    and JARVIS execute (changed completions and check-ins).
  - `?today=` local date on those routes.
- **Web:** an Automations panel on the JARVIS screen (create with trigger,
  filter, and command; on/off; delete; last-run status). Task updates and
  JARVIS execute send `today`.
- **Tests:**
  - core 104: templates, restrictions, injection, matching, end-to-end
    fire with a failing rule.
  - smoke: validation, fires once from routes and JARVIS, no injection,
    disabled rules, 401.
  - browser e2e 23/23: create a rule, it runs, its status shows, delete.

### 2026-10-22 — M4 slice: Customizable dashboard (D-023)
- **Migration 0016:** `preferences`. Schema version 16.
- **Core:** `preferences` module (typed document, validated widgets,
  lenient reads, partial PATCH with `null` reset), included in the export.
- **Worker:** `GET`/`PATCH /api/v1/preferences`.
- **Web:**
  - Home is now a dashboard of widgets: capture, today (events and due or
    overdue tasks, completable), habits (check off), recent notes, system
    status (with offline readiness), and modules.
  - Customize mode reorders, hides, adds, and resets widgets.
    `usePreferences` caches the layout and queues changes offline.
- **Tests:**
  - core 100: validation, reset, lenient reads.
  - web 51: layout helpers.
  - smoke: validate, patch, reset, export, 401.
  - browser e2e 22/22: hide and move widgets, persisted on the server
    and across a reload, then reset.

### 2026-10-22 — Hardening: no silent list truncation (D-022)
- **Bug:** the tasks list was `ORDER BY created_at LIMIT 1000`. Past 1,000
  tasks in total (including completed), new tasks would silently stop
  appearing. Other lists had the same latent problem at their limits.
- **Fix:**
  - Tasks list every open task plus the 500 most recently closed;
    creating more than 2,000 open tasks is refused.
  - Notes (2,000), events (2,000), projects (500), inbox (500), habits
    (200), and files per folder (1,000) refuse creates past their caps.
    Each repository gains a `count` / `count_open` / `count_in_folder`;
    D1 has a shared `count` helper.
  - The Tasks UI notes when Done/All shows only recent completions.
- **Tests:** core 98 (task list composition and cap, habit cap per owner,
  folder cap on upload and move).

### 2026-10-22 — M2 slice: JARVIS agenda and habit check-ins
- **Refactor:** `jarvis::CommandTargets` is now a trait with associated
  repository types instead of a struct with seven type parameters. The
  Worker's `Targets` and the test fixture implement it, and the service
  functions take `&C: CommandTargets`.
- **Commands:**
  - `Agenda { date }` (read): events (expanded), tasks due, overdue count,
    and habits scheduled but not checked.
  - `CheckHabit` (write): resolved by habit name; the result reports the
    streak.
  - Parser: `agenda [date]`, `what's on [date]`, `schedule [for] date`,
    `check in|check off <habit> [today|yesterday|YYYY-MM-DD]`.
- **Tests:** core 95 (parser cases; agenda message; check-in with streak;
  unresolved habit), smoke (agenda + check-in on D1).

### 2026-10-22 — M4 slice: Calendar (D-021)
- **Migration 0015:** `events`. Schema version 15.
- **Core:** `calendar` module:
  - Validation: dates, `HH:MM` times, end ≥ start, at most 366 days long.
  - Repeat expansion (`occurrence_starts`, `occurrences`) and `agenda`
    (≤ 400 days).
  - Create (client ids), partial update (moving the start keeps the
    length), and delete. Events are included in the export.
- **Worker:** `/api/v1/events` (list, create, agenda, patch, delete) and
  the D1 repository.
- **Web:**
  - `lib/calendar.ts` mirrors the expansion and builds a Monday-first
    month grid.
  - `useEvents` runs changes through the outbox, so they work offline.
  - Calendar module: month grid with events and due tasks, a day panel,
    and an event form (all-day/timed, multi-day, repeat + until, location,
    notes, delete).
- **Tests:**
  - core 93: expansion edge cases (31st, Feb 29), sorting, validation,
    move, scope, idempotency.
  - web 49: expansion parity, month grid, event ops.
  - smoke: validation, weekly agenda, move, all-day, export, 401, delete.
  - browser e2e 21/21: add an event today, see it in the cell and day,
    then delete it.

### 2026-10-22 — M4 slice: Habits (D-020)
- **Migration 0014:** `habits` and `habit_checkins`. Schema version 14.
- **Core:** `habits` module: create (client ids), update, archive, delete,
  idempotent `set_check`, list with a check-in window and streaks. Habits
  are included in the export with every check-in date.
- **Worker:** `/api/v1/habits` routes and the D1 repository. Delete removes
  check-ins explicitly.
- **Web:**
  - Habits module: add with day picker, a last-7-days check-in row,
    streak, rename/reschedule, archive/restore, and delete.
  - `useHabits` runs everything through the outbox, so it works offline.
    `lib/habits.ts` mirrors the streak rule.
  - Module registry: offline flags corrected (inbox, tasks, projects,
    notes, and journal work offline).
- **Tests:**
  - core 90: streak rules, lifecycle, validation, idempotency, export.
  - web 44: streak parity, toggles, habit ops replay.
  - smoke: validation, idempotent check-ins, streak, archive, export, 401,
    delete.
  - browser e2e 20/20: add a habit, check off today, streak on the server.

### 2026-10-22 — M2 slice: JARVIS project commands
- **Core:**
  - `CreateProject`, and `ListProjects`. Progress counts top-level,
    non-cancelled tasks, as on the Projects screen.
  - `CreateTask` gains an optional project (`project`/`project_id`). Serde
    defaults keep stored plans readable.
  - The project is resolved at plan time: an exact match first, then a
    unique partial match. If several match, the candidates are listed.
  - A project created by an earlier step of the same plan is resolved by its
    exact name when the plan runs.
  - `CommandTargets` gains `projects`, with shared `pick`/`ambiguity` helpers.
- **Parser:** `new project <name>`, `list projects`, and
  `add task <title> in|to|for project <name> [due …]`. The date may come
  before or after the project clause.
- **Tests:**
  - core 87: parser clauses, resolution, forward reference.
  - smoke: a project and its task created in one plan on D1, progress
    listing, and an unresolved project returning 422.

### 2026-10-22 — M3 slice: Wiki links and backlinks (D-019)
- **Core:** `notes::wiki_links` (targets of `[[Title]]` / `[[Title|label]]`),
  `display_title` (shared with summaries), `NoteService::backlinks`, and
  `NoteRepository::body_like` (LIKE pre-filter, exact check in core).
- **Worker:** `GET /api/v1/notes/{id}/backlinks`.
- **Web:** `lib/wiki.ts` (same parsing; resolves against the cached notes
  list, so outgoing links work offline). The note editor's wiki section
  opens linked notes, creates missing ones (titled, offline too), and lists
  backlinks (cached per note).
- **Tests:** core 85, web 39, smoke (backlinks with alias/case, near misses
  excluded, 404), browser e2e 19/19 (create from link, follow backlink).

### 2026-10-22 — M3 slice: Offline notes and journal (D-018)
- **Core:** `NewNote.id` (client id; `NoteError::Exists` → 409). Journal
  `expected_updated_at: 0` = create only (tested).
- **Web:**
  - `db.ts`: outbox entries gain `doc`/`merge`/`rev`; `enqueueMerged`,
    `pendingFor`, `settle` (rebase if edited mid-flight), `deleteValue`.
  - `sync.ts`: `note.create/save/delete` and `journal.save` ops; replay
    reports new versions and conflicts.
  - `useSync` stores conflicts (`conflict:<doc>`), alerts, re-runs when work
    arrives mid-replay, and sends versions/conflicts with `SYNCED_EVENT`.
  - `useAutosaveDoc` queues offline (status "saved on this device"),
    restores queued edits and stored conflicts on open, and `discard()`
    before delete.
  - Notes and Journal stay editable offline; offline note create/delete.
- **Fix:** the journal deep-link regex had lost its backslashes
  (`/^d{4}-…/`), so `#/journal?date=` never matched. Likely cause: shell heredoc
  edits lose backslashes in this environment (reproduced this session), so
  edit code containing `\` with the Edit tool.
- **Tests:** core 83, web 37 (coalescing, versions, conflicts, mid-flight
  rebase), smoke (note client id, journal create-only), browser e2e 18/18
  (offline note and journal edits sync; a conflicting journal edit from
  another device surfaces; keep mine wins; editing with the server down).

### 2026-10-22 — M3 slice: Offline Projects
- **Core:** `NewProject.id` (optional client id; `ProjectError::Exists` →
  409), with a unit test.
- **Web:** `project.create/update/delete` outbox ops and
  `applyProjectLocally`. `useProjects` uses `runOrQueue` and reloads after
  sync. The Projects screen stays editable offline; links stay online-only.
- **Tests:** core 82, web 34, smoke (project client-id replay → 409),
  browser e2e 18/18 (the offline step also creates a project, then deletes
  it through the UI after sync).

### 2026-10-22 — M3 slice: Offline Inbox capture
- **Core:** `Capture.id` (optional client id; `InboxError::Exists` → 409).
- **Web:**
  - `hooks/offline.ts`: shared `runOrQueue` (server first, else apply
    locally and queue). `useTasks` was refactored onto it.
  - `lib/sync.ts`: `inbox.capture` / `inbox.delete` ops and
    `applyInboxLocally`.
  - `useInbox`: capture and discard queue offline; triage stays online-only.
    The Inbox and Home capture boxes stay enabled offline.
- **Tests:** core 81, web 33 (inbox replay test), smoke (inbox client-id
  replay → 409, discard replay → 404), browser e2e 18/18 (the offline step
  now also captures to the inbox and checks it reaches the server).

### 2026-10-22 — M3 slice: Offline edits for Tasks
- **Core:** `NewTask.id` (an optional client id; `TaskError::Exists` → 409).
- **Web:**
  - IndexedDB v2 with an `outbox` store (a version change closes old
    connections).
  - `lib/sync.ts`: replay with idempotency rules, plus `applyLocally` and
    `clientId`.
  - `useSync`: replays on load, on reconnect, and on enqueue; drives the
    pending chip and rejected alerts.
  - `useTasks` queues offline (or when earlier changes are queued) and
    reloads after sync. Tasks stay editable offline.
- **Tests:** web 32 (6 sync tests with fake-indexeddb), smoke 29/29
  (idempotent create), browser e2e 18/18 (offline via DevTools emulation:
  queue → reconnect → on server).

### 2026-10-22 — M3 slice: Document library
- **Core:** `library` module: documents are files by type or extension.
  Progress covers status, pages, a derived percent, auto reading/finished,
  and re-reading. The export includes `reading_progress`.
- **Worker:** migration `0013_reading_progress.sql` (schema v13),
  `d1/library.rs` (files via the files repository), `/api/v1/library`.
- **Web:** Library module (status and progress editor, progress bars,
  "currently reading"). PDFs open via a blob URL in a new tab; ePubs
  download.
- **Tests:** core 79, smoke 28/28, browser e2e 17/17.

### 2026-10-21 — M3 slice: Private file management
- **Core:** a `files` module (folder and name validation, quota 1 GiB
  default, 95 MiB per-file cap, metadata-only rename and move, an RFC 6266
  `content_disposition`). The legacy `storage` module was removed, and export
  now lists file metadata.
- **Worker:** migration `0012_files.sql` (schema v12) and `d1/files.rs`.
  `r2.rs` is now `R2Blobs`. `/api/v1/files` streams uploads from the request
  body into R2 and downloads via the runtime (no buffering). The
  `/api/v1/storage/*` routes were removed. `DIRECTORY_QUOTA_BYTES` var is
  optional.
- **Web:** Files module with breadcrumbs (`#/files?folder=`), new folder,
  multi/drag-drop upload, a usage bar, rename/move/delete, and download links.
- **Tests:** core 76, web 26, smoke 27/27, browser e2e 16/16.
- **Docs:** ARCHITECTURE (files API, data), MODULES, ROADMAP.

### 2026-10-21 — Universal search (+ JARVIS find)
- **Core:** `search` module: validation, LIKE escaping, Unicode-safe
  snippets, ranking (title match, then recency), and a `SearchSource` trait.
  JARVIS gains a read-only `Find` command (parser: find, search, look up),
  and its targets include a search source.
- **Worker:** `d1/search.rs` (per-kind escaped LIKE; derived note titles),
  `GET /api/v1/search`.
- **Web:** Search module (debounced, highlighted, linkable `#/search?q=`) and
  a global `/` shortcut. `lib/search.ts` holds the types (no lib → module
  imports).
- **Tests:** 4 core tests, a smoke search check (cross-kind ranking,
  literal `%`/`_`, JARVIS find), and a browser e2e search step.
- **Voice input** is deferred pending owner approval (privacy of browser
  speech services).

### 2026-10-21 — M2 slice: JARVIS presets
- **Core:** `jarvis::presets` (name and input validation, dry-parse on
  save, a 50-per-owner limit).
- **Worker:** `d1/presets.rs` and preset routes. Migration
  `0011_jarvis_presets.sql` (schema v11).
- **Web:** preset chips (run → preview → approve), delete, and "save as
  preset" on current and history plans.
- **Tests:** 2 core tests, a smoke presets check, and a browser e2e
  (save → chip → preview → cancel).

### 2026-10-21 — M2 slice: JARVIS command layer
- **Core:**
  - `jarvis` module: `Command` enum with risk and summaries, the
    `IntentProvider` trait, and `DeterministicParser`. The grammar covers
    tasks with due dates (today, tomorrow, weekdays, ISO), complete-by-name,
    note, journal, capture, list, and `;`/`then` chaining; it's ASCII-safe
    for any Unicode input.
  - `JarvisService`: plan, resolve, execute (claim), cancel, and history.
  - `JournalService::append` is shared with the inbox. New date arithmetic
    in `validate`.
- **Worker:** `d1/jarvis.rs` (JSON columns; atomic claim), `http/jarvis.rs`.
  Migration `0010_jarvis.sql` (schema v10).
- **Web:** the JARVIS console (preview cards, approve/cancel, results with
  deep links, example chips, history).
- **Tests:** 11 new core tests (parser and service), a smoke JARVIS check, and
  a browser e2e JARVIS step. Two e2e timing issues fixed (uppercase
  `innerText`, a remounted editor).

### 2026-10-21 — M1 exit review
- **Security pass:** every non-public handler resolves a `Principal`
  (audited mechanically); the public set is health, auth setup/login
  (throttled), and logout.
- **CI:** `npm run ci` runs verify, smoke, and browser e2e as one gate. The
  browser e2e `fill` now waits for editors to mount (fixed a flaky step).
- **Docs:** a deploy readiness checklist in docs/ARCHITECTURE.md; ROADMAP
  marks M1 feature-complete.

### 2026-10-21 — M1 slice: Data export
- **Core:** `export` module: versioned document, an `ExportSource` trait,
  `LinkRecord`, and a test asserting no owner or credential fields.
- **Worker:** `D1ExportSource` composes the existing repositories
  (`all()` added for notes, journal, and links). `GET /api/v1/export` is
  served as an attachment.
- **Web:** a Settings "export my data" download.
- **Tests:** a core export test, a smoke export check (completeness and a
  secret scan), and a browser export step.

### 2026-10-21 — M1 slice: Entity linking
- **Core:** `links` module: `EntityRef` (task, note, project, journal day),
  normalized pairs, idempotent symmetric linking, both ends validated as
  existing and owned, and lazy cleanup of dangling links.
- **Worker:** `d1/links.rs` (titles resolved per kind; note titles via the
  core summary derivation), `http/links.rs`. Migration `0009_links.sql`
  (schema v9).
- **Web:** `LinkedSection` (list, unlink, and a picker over tasks, notes,
  projects, and dates) in all four editors. Deep links with `useHashParam` in
  Tasks, Notes, Journal, and Projects.
- **Tests:** 3 core link tests, web route and filter tests, a smoke links
  check, and a browser e2e step (picker, deep link, back-link).

### 2026-10-21 — M1 slice: Universal inbox
- **Core:** `inbox` module: capture validation, and triage into a task
  (first line becomes the title, the rest becomes notes, nothing dropped), a
  note, or a journal append, via the target module services (D-015). Notes and
  journal in-memory repositories are shared for tests.
- **Worker:** `d1/inbox.rs`, `http/inbox.rs` (triage builds task, note, and
  journal repositories). Migration `0008_inbox.sql` (schema v8).
- **Web:** `useInbox` hook, a `CaptureBox` component (Enter to capture), the
  Inbox module with triage actions and result links, and a Home capture panel
  with the inbox count. The Sprint 00 welcome copy was removed.
- **Tests:** 4 core inbox tests, a smoke inbox check (all three targets plus
  validation), and a browser e2e capture-and-triage step.

### 2026-10-21 — M1 slice: Journal
- **Core:** `journal` module: entries keyed by `(owner, date)`, mood 1–5,
  upsert with optimistic concurrency, a create race resolved as conflict, and
  range validation (≤ 366 days, leap-aware).
- **Worker:** `d1/journal.rs` (`ON CONFLICT DO NOTHING` insert, conditional
  update), `http/journal.rs`, and routes. Migration `0007_journal.sql`
  (schema v7).
- **Web:**
  - New `useAutosaveDoc` hook (shared load, offline fallback, debounced
    versioned saves, conflicts, flush on unmount), adopted by Notes and
    Journal, plus a shared `ConflictBanner`.
  - Journal module: month list with mood meter, day editor, mood picker, and
    day and month navigation.
- **Tests:** 4 core journal tests, web date tests, a smoke journal check, and
  a browser e2e Journal step.

### 2026-10-21 — M1 slice: Notes
- **Core:** `notes` module: summaries with derived titles and excerpts,
  validation (100k chars), and optimistic concurrency (`NoteError::Conflict`
  carries the winner; versions strictly increase).
- **Worker:**
  - `d1/notes.rs` (list returns only `substr(body, 1, 400)`; conditional
    `update_if`) and `http/notes.rs` (409 body includes the current note).
  - New `read_json_limited` (512 KiB for notes).
  - Migration `0006_notes.sql` (schema v6).
- **Web:**
  - Notes module rewritten for the server: list, editor with 800 ms debounced
    autosave and save-state indicator, flush on switch, pin, delete, a
    conflict banner ("use theirs" / "keep mine"), and an offline read-only
    cache per note.
  - `useNotes` migrates legacy IndexedDB Scratchpad notes once.
  - `ApiError.body`; `useCachedList` now returns a stable `reload`.
- **Tests:** 3 core notes tests, web summary tests, a smoke notes check
  (including 409), and browser e2e for legacy migration, autosave, and offline
  cached notes and tasks.

### 2026-10-21 — M1 slice: Projects
- **Core:**
  - `projects` module (validation, archive, owner scoping).
  - Tasks gain `project_id`: top-level only, checked against owned projects
    via `TaskRepository::project_exists`, clearable by PATCH `null`.
- **Worker:** `d1/projects.rs` (delete unassigns tasks in the same batch),
  `http/projects.rs`, and a shared `auth::principal` guard. Migration
  `0005_projects.sql` (schema v5).
- **Web:**
  - Generic `useCachedList` hook (server list + offline cache), now used by
    `useTasks` and `useProjects`.
  - Projects module with progress bars.
  - Tasks: a project filter in the URL (`#/tasks?project=`), quick add into
    the filtered project, and a project picker in the detail panel.
  - The phone tab bar now scrolls horizontally.
- **Tests:** core project tests and task-project tests, web progress and hash
  tests, a smoke projects check, and a browser e2e Projects step.

### 2026-10-21 — M1 slice: Tasks
- **Core:**
  - `tasks` module: model, status/priority enums, `completed_at` bookkeeping,
    and one-level subtasks validated against the owner.
  - `validate` helpers (line, text, `YYYY-MM-DD` date, PATCH double-option).
  - `Entropy` moved to a shared `entropy` module with `new_id`/`is_id`.
- **Worker:** `d1/tasks.rs` (explicit cascade delete), `http/tasks.rs`, and
  routes. Migration `0004_tasks.sql` (schema v4).
- **Web:**
  - `lib/tasks.ts` (sorting, due labels, tree) with tests.
  - `useTasks` hook (server state with an IndexedDB read-only cache).
  - `modules/Tasks.tsx`: quick add, filters, completion checkbox, a detail
    editor (title, status, priority, due date, notes, subtasks), and a delete
    confirmation.
  - Shared `inputClass`.
- **Tests:** 9 new core tests, 4 web tests, a smoke task check, and a browser
  e2e Tasks step. Optional `SCREENSHOT_DIR` screenshots in the browser e2e.

### 2026-10-21 — Security: auth rate limiting
- Core `rate_limit` (fixed window, `RateLimitStore` trait).
- D1 store with an atomic upsert and purge (migration 0003, schema v3).
- Setup and login endpoints return 429 with `Retry-After` after 30 requests per
  IP per 10 minutes.
- Smoke check added; the sign-in screen shows a friendly message.

### 2026-10-21 — M1 slice: owner identity (passkeys)
- **Core:**
  - `identity` module: WebAuthn verification (ES256/RS256, UV required,
    sign-count clone detection), single-use purpose-bound challenges, sessions
    (30-day sliding, 90-day cap), and device tokens. Storage is SHA-256 only.
  - `IdentityRepository` and `Entropy` traits.
  - `encoding` helpers.
  - Storage is now owner-namespaced (`u/<user_id>/`).
  - Removed the shared-token `auth` module.
- **Worker:**
  - `d1/identity.rs` repository with an atomic owner create; `entropy.rs` uses
    Web Crypto.
  - `http/` split into `auth`, `storage`, and `health`, with the `authenticate`
    guard (bearer token > cookie, plus an Origin check on cookie writes).
  - Auth routes; device tokens can't manage credentials.
  - Migration `0002_identity.sql` (schema v2).
- **Web:**
  - `lib/webauthn.ts`; `Api` client (cookie or bearer).
  - `useSession`, which falls back to an offline cached session and re-checks on
    401.
  - `AuthScreen` (setup and sign-in) and the `Settings` module (passkeys,
    tokens, sign-out).
  - Files now use the session.
- **Tests:**
  - 16 new core tests: WebAuthn vectors including RS256, service flows, and
    storage isolation.
  - Web tests for the API client and WebAuthn conversions.
  - `smoke.mjs` rewritten around an isolated dev server and a software
    authenticator.
  - New `browser-e2e.mjs` with a CDP virtual authenticator (replaces
    `offline-check.mjs`).
- **Config:** `DIRECTORY_SETUP_TOKEN` secret, plus `DIRECTORY_RP_ID` and
  `DIRECTORY_ORIGINS` vars. `DIRECTORY_API_TOKEN` was removed.
- **Docs:** ARCHITECTURE (identity, API, deploy), DECISIONS D-009 to D-013,
  ROADMAP milestones, MODULES design status, AGENTS Definition of Done.

### 2026-10-21 — Audit of Sprint 00
- **Verified:** `npm run verify` passes.
- **Locally verified:** D1 migrations, the R2 proof of concept, and PWA offline.
- **Scaffolded:** auth was a shared token.
- **Unverified:** deployment.
- **Docs:** moved to `docs/`. Committed the baseline (`5c523d4`).

### 2026-10-21 — Sprint 00: Infrastructure foundation
- Monorepo, React/Vite/Tailwind PWA shell, portable Rust core with a Worker
  adapter, health endpoint, D1 migration 0001, R2 proof of concept, service
  worker and offline shell, smoke and offline checks, doc set.
