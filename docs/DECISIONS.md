# Decisions

Architecture decision log. Add new entries at the bottom; supersede entries
rather than editing them.

## D-001 — One Worker for UI and API (modular monolith)
**Status:** accepted (Sprint 00)
A single Worker uses Static Assets for the PWA, and `run_worker_first` routes only
`/api/*` to Rust. This means one deploy, one origin (no CORS, simpler auth
cookies later), and static traffic that doesn't count against Worker requests.
Pages and separate API Workers were rejected as unnecessary services.

## D-002 — Rust core crate separate from the Workers adapter
**Status:** accepted
`directory-core` has no Cloudflare dependency and exposes async traits
(`ObjectStore`, `SystemRepository`). `directory-worker` implements them with
`workers-rs` 0.8 (built by `worker-build`). Core is tested natively with plain
`cargo test` and is reusable by Windows and iOS clients. The traits don't require
`Send`, because Workers is single-threaded.

## D-003 — No PWA framework; hand-written service worker
**Status:** accepted
A ~20-line Vite plugin injects the precache list into `sw/service-worker.js`.
This avoids Workbox and `vite-plugin-pwa` dependencies for a small,
well-understood caching policy. Revisit if background sync or complex runtime
caching is needed.

## D-004 — Sprint 00 auth: shared bearer token (temporary)
**Status:** superseded by D-009 (2026-10-21)
Private routes require `Authorization: Bearer <DIRECTORY_API_TOKEN>` (a Worker
secret, at least 32 characters, constant-time compare, fails closed). The
decision logic sits in core (`auth.rs`) so it can be swapped. Options for
Sprint 01:
(a) **Cloudflare Access** (Zero Trust free tier, up to 50 users), with the Worker
validating the Access JWT. No auth code to maintain, but native clients need
service tokens or an Access login flow.
(b) **Passkey (WebAuthn) + session cookie** stored in D1. Fully self-contained
and good on iPhone, but more code.
Recommendation: (a) for the web deploy, plus per-device API tokens for native
clients. **Needs owner decision.**

## D-005 — npm workspaces, pinned versions
**Status:** accepted
pnpm wasn't installed, and npm workspaces are sufficient. Exact versions are
pinned. npm 12 blocks install scripts by default, so `workerd` and `esbuild` are
allow-listed in `package.json#allowScripts`.

## D-006 — Tailwind v4 via `@tailwindcss/vite`, CSS-variable theme
**Status:** accepted
Design tokens are CSS variables redefined for `prefers-color-scheme: dark`. The
system font stack plus a monospace stack (Cascadia / SF Mono) avoids font
downloads and works offline.

## D-007 — Release profile without `strip`
**Status:** accepted
`strip = true` removes the wasm `target_features` section, and `wasm-bindgen`
then fails with "externref table required for catch wrappers". The release
profile uses `opt-level = "z"`, LTO, and one codegen unit; `wasm-opt` runs via
`worker-build`.

## D-008 — Hash-based client routing
**Status:** accepted
`#/module` routes need no router dependency and behave identically offline and
in installed PWAs. Revisit if deep links or shareable URLs need clean paths.

## D-009 — Owner auth: passkeys + D1 sessions + device tokens
**Status:** accepted (owner decision, 2026-10-21)
- **Sign-in:** WebAuthn passkeys with user verification required. They're
  verified in portable Rust: `p256` for ES256 and `rsa` for RS256, using
  stable crate lines (p256 0.13, rsa 0.9, sha2 0.10) to avoid mixed digest
  versions.
- **Bootstrap:** the first passkey is registered with a one-time setup secret.
- **Sessions and tokens:** browsers use an opaque session cookie, and native
  clients use revocable device tokens. Only SHA-256 hashes are stored.
- **Why passkeys over Cloudflare Access:** self-contained, testable locally, and
  cheap per request (a signature check versus password hashing, which could
  exceed the Workers Free 10 ms CPU limit). They also work with Windows Hello
  and Face ID.
- **Rejected:** Cloudflare Access (account setup, harder local dev) and
  passwords (CPU cost, phishing risk).
- **Known gap:** no rate limiting on login options/verify yet (tracked in
  PROGRESS).

## D-010 — Storage is owner-scoped in core
**Status:** accepted
`StorageService::new(store, owner_id)` maps every key to `u/<owner_id>/<key>`
and strips the prefix from results, so handlers can't address another
principal's objects even if multiple users exist later.

## D-011 — End-to-end tests drive real infrastructure locally
**Status:** accepted
- `npm run smoke` starts an isolated `wrangler dev` with a fresh D1/R2 state
  directory and generated secrets. It uses a Node software authenticator for
  the full identity lifecycle.
- `npm run test:browser` drives headless Chrome/Edge over CDP with a virtual
  WebAuthn authenticator, so it exercises real `navigator.credentials`.
- No Playwright or Puppeteer dependency.

## D-012 — Release milestones instead of a single "production" finish line
**Status:** accepted
Releases: M0 Foundation → M1 Private Alpha (auth + functional core) → M2 JARVIS
Alpha → M3 Knowledge & Offline Beta → M4 Personal OS → M5 1.0. Each milestone
has exit criteria in ROADMAP.md. A milestone ships to Cloudflare only after the
owner approves deployment.

## D-014 — Optimistic concurrency for long-form text
**Status:** accepted
Notes (and future long-form entities) use `updated_at` as a version. Clients
send `expected_updated_at`; the repository writes with
`… WHERE updated_at = ?`. A mismatch returns `409` with the current version,
and the user chooses "use theirs" or "keep mine" (a forced write with no
expected version). Versions strictly increase even within one millisecond.
Short fields (tasks, projects) stay last-write-wins until M3 sync.

## D-015 — Cross-module operations go through module services
**Status:** accepted
The inbox triages through `TaskService`, `NoteService`, and `JournalService`
(the same validation and ownership rules) via a `Targets` struct of
repositories, never through another module's tables. This is the pattern
JARVIS commands will follow in M2. There are no cross-module D1 transactions:
operations are ordered so that a failure can only leave a duplicate source
(e.g. an inbox item still present), never lose data.

## D-016 — JARVIS: typed commands, preview, approval, provider-independent
**Status:** accepted
- **Input:** text becomes typed `Command`s through an `IntentProvider`. Today
  that's a deterministic parser; an AI provider can implement the same trait
  later, which needs owner approval for any paid or external service.
- **Execution:** every command runs through the module services as the
  caller (D-015). JARVIS never touches tables directly.
- **Approval:** read-only plans execute immediately. Anything that writes is
  stored `pending` with a preview and a 10-minute expiry, and runs only after
  approval via an atomic `pending → running` claim (no double execution).
  Multi-step plans stop at the first failure (`failed`, later steps skipped).
- **Resolution:** name-based references ("complete dentist") are resolved
  during planning. Zero or several matches are rejected with a clear message
  rather than guessed.

## D-044 — JARVIS Ask: the web conversation is the primary iPhone path
**Status:** accepted (owner goal, 2026-10-24: "mobile-first JARVIS web
interface … replacing the planned Apple Shortcuts integration as our
primary iPhone experience"). The microphone header change below is
**proposed, awaiting owner approval**.

A new module, `ask` (`#/ask`, `modules/Ask.tsx`), is a conversation over
the existing `POST /api/v1/jarvis/ask` contract (D-042). There is no new
endpoint and no backend change. The parser, planner, approval, and
once-only execution are unchanged.

- **Auth:** the passkey session cookie, the same as every web screen.
  `ask` already accepted sessions; cookie POSTs need an allowed `Origin`
  (CSRF check), which same-origin `fetch` sends. The page never holds a
  device token. JARVIS-only tokens stay for the optional Shortcut.
- **Confirmation:** a `pending` answer shows Confirm and Cancel. They send
  `text: "yes"` or `"no"` with `confirm: plan_id`. The client refuses a
  second send while one is in flight, and the server runs a plan at most
  once. Sending a new request drops (doesn't run) an unconfirmed change.
- **Speech input:** feature-detected (`SpeechRecognition` /
  `webkitSpeechRecognition`, a secure context, and the Permissions-Policy
  where the browser exposes it). Directory never records or uploads
  audio. When available, the *browser's* speech service transcribes:
  Apple on iPhone and Mac Safari, Google in Chrome. Only the text reaches
  Directory. When it's unavailable, the mic button focuses the text box,
  so the iPhone keyboard's dictation key (system dictation) can be used.
- **Current policy blocks web recognition:** the app shell sends
  `Permissions-Policy: microphone=()` (docs/SECURITY.md). So today voice
  input on the web is keyboard dictation. Turning on in-page recognition
  needs `microphone=(self)` in `apps/web/public/_headers`. That is a
  security-policy change (AGENTS.md), so it's not made here. Apple says
  recognition is unavailable in Home Screen web apps (WebKit bug 225298),
  so even with the change, an installed Directory may still need keyboard
  dictation.
- **Speech output:** optional "voice reply" (`speechSynthesis`, on-device
  voices), off by default. The choice is a per-device `localStorage`
  flag, which is not a secret.
- **Reachability:** `ask` is second in the module list (the phone tab bar
  and the sidebar). The PWA manifest gains a `shortcuts` entry
  (`/#/ask`); Android and desktop Chrome honour it, iOS ignores it.

## D-043 — Optional AI intent parsing: OpenRouter free models, parser first
**Status:** accepted (owner goal, 2026-10-24: "optional OpenRouter
free-model adapter, $0 default budget, no automatic paid fallback")

`IntentProvider` is now `ParserThenModel`:
- The deterministic parser always runs first.
- Only a sentence it doesn't recognise (`ParseError::Unknown`) goes to the
  model. A recognised command with a bad date or missing text doesn't.

The model:
- Gets a fixed system prompt plus "TODAY + REQUEST", and nothing else: no
  tasks and no ids.
- Must reply with a JSON array of `AiCommand`s, a restricted set (create
  or update or complete task, priorities, suggest, list, agenda, capture,
  find) with **no id fields**.
- Its reply is validated (dates, lengths, minutes, at most 5 steps),
  converted to `Command`s, resolved by name, and approved exactly like
  typed input.
- Any failure (HTTP, junk, invalid) returns the parser's own "didn't
  understand".

Cost controls:
- AI is off unless the secret `OPENROUTER_API_KEY` and the var
  `JARVIS_AI_MODEL` are both set, and the model id ends in `:free` (not
  `openrouter/…` routers).
- There are no fallback models or routing options in the request, and a $0
  key can't pay.
- A per-owner daily cap (`JARVIS_AI_DAILY`, default 40) is counted in the
  rate-limit table. The cap fails closed.

Privacy: the request text goes to OpenRouter and the model's provider; the
owner opts in by setting the key. The adapter is in the Worker
(`ai.rs`), and the logic is in core (`jarvis::ai`), so another provider
can be added behind `TextModel`.

## D-042 — JARVIS on iPhone: Apple Shortcuts, JARVIS-only tokens
**Status:** accepted (owner goal, 2026-10-24)
The iPhone voice path is an Apple Shortcut: Dictate Text, then
`POST /api/v1/jarvis/ask`, then Speak Text. Speech recognition and
synthesis stay on Apple's side. Directory receives only the transcript, and
has no custom speech recognition, voice synthesis, or wake word.

`ask` is a thin layer (`jarvis::voice`) over the existing command layer
(D-016): the same parser, resolution, approval, and once-only execution.
Each reply has a `speech` line.
- Writes come back `pending` with "Say yes to confirm".
- The Shortcut dictates the answer and posts it back with `confirm: plan_id`.
- Only a clear, short yes or no counts. Anything mixed or unclear asks
  again.
- A repeated yes answers "That was already done": the plan claim prevents
  duplicates.
- Understanding problems are HTTP 200 with `speech`, so the Shortcut
  always has something to say. Auth problems stay 401/403.

Device tokens gain a **scope** (migration 0022):
- `full` (the default, as before) or `jarvis`.
- A `jarvis` token authenticates as `AuthMethod::JarvisToken`. The guard
  every data route uses (`http::auth::principal`), and the auth-route
  guard, both refuse it with `403 token_scope`.
- Only `/api/v1/jarvis/ask` uses `jarvis_principal`, which accepts it.
- `/auth/session` treats it as signed out.
- An unknown stored scope reads as `jarvis`, the narrowest.

This narrows what a token on a phone can do: it can't list, export, or
download data wholesale. It loosens nothing: existing tokens and sessions
behave exactly as before.

## D-041 — A deterministic, explainable planner that only proposes
**Status:** accepted (owner goal, 2026-10-24)
`directory-core::planner` scores open tasks with fixed, documented points.
Every point carries a reason, so the planner can always say why.

| Factor | Points |
| --- | --- |
| Urgency, overdue | 50, plus 2 per day overdue (capped at 10 days) |
| Urgency, due today / tomorrow / in 2–3 / 4–7 / 8–14 days | 45 / 35 / 25 / 15 / 5 |
| Importance, priority high / medium / low | 30 / 20 / 10 |
| Momentum, already in progress | 10 |
| Dependencies, a subtask (unblocks its parent) | 5 |
| Stale, undated and 14+ days old | 3 |

Dependencies use the existing one-level subtasks. A parent with open
subtasks is blocked, so it isn't offered. Its subtasks inherit its
deadline and priority when those are stronger.

With a time budget, picks are filled greedily in rank order, and tasks that
don't fit are counted (`too_long`). Tasks without an estimate count as 30
minutes and are labelled "no estimate". Ties break by deadline, then
shorter task, then id. The output is deterministic.

Tasks gain an optional `estimate_minutes` (1–1440, migration 0021).

The planner never writes. `GET /api/v1/tasks/plan` and the JARVIS
`priorities`/`suggest` commands are read-only. Re-dating or
re-prioritising goes through `update task` commands, which need approval.
AI may only phrase a request (minutes, which task). It never computes
scores.

Constraints: a time budget, and one project. The project is a `project_id`
on the API, or "… for project <name>" for JARVIS, resolved to an active
project by name. The Tasks plan panel follows the project filter.

Explicit task-to-task dependencies (beyond subtasks), calendar-aware free
time, and Jev as an optional classifier are future work. None is an MVP
dependency.

## D-040 — The repo lives outside OneDrive
**Status:** accepted (owner request, 2026-10-24)
OneDrive sync locked `node_modules`, `target`, and SQLite state, which
caused flaky e2e startups (SQLITE_READONLY). The active repo is now
`C:\Users\mchow\dev\jarvis`. The OneDrive copy stays read-only at 9b9d978
until the owner approves deleting it.

## D-039 — A cached list ignores responses that newer changes overtook
**Status:** accepted
- `useCachedList` gives each load a token from `lib/gate.ts`. A local edit
  (`replace`, `mutate`) or a newer load makes older tokens stale, and a
  stale response (or its offline fallback) is dropped.
- Before this, a reload that started just before an offline edit could
  resolve after it and overwrite the list and its cached copy. The edit
  stayed queued and synced, but disappeared from view until then. Two
  overlapping reloads could also land out of order.
- A dropped response isn't retried. The list keeps the newer state, and
  the next reload (on sync or reconnect) brings it up to date.

## D-038 — Search ignores case for all letters, not just ASCII
**Status:** accepted
- SQLite `LIKE` folds case only for ASCII, so "über" missed "Über".
  Core now plans each query. An ASCII query uses `LIKE` as before. A
  query with other letters narrows `LIKE` by its longest ASCII run
  ("ber"), or by nothing when it has none (Greek, CJK), and fetches up to
  100 recent rows per kind.
- Every row is then matched in core, per character, with Unicode lower
  case, on the same fields as the SQL (journal: body only). The ranking
  and the 50 per kind and 50 overall caps are unchanged.
- No migration and no new dependency. FTS5 (`unicode61`) stays the
  option for larger data, behind `SearchSource`.

## D-037 — Links work offline
**Status:** accepted
- Each item's link list is cached (`links:<kind>:<id>`). The picker
  offers the cached tasks, notes, and projects when the server is
  unreachable.
- Linking queues `link.create { from, to }`, which the server handles
  idempotently per pair, so no client link id is needed. The local row
  gets a placeholder id (`local:…`) until the next sync reloads the list.
- Unlinking a synced link queues `link.delete { link_id }` (a 404 is
  done). Unlinking a placeholder removes its queued create from the
  outbox (`LocalDb.dropWhere`), so nothing reaches the server.
- The other item's cached list isn't updated locally (its own title isn't
  known there). The link shows on that side after the sync.

## D-036 — Inbox triage queues offline as one server-side operation
**Status:** accepted
- Triage offline queues `inbox.triage { id, to, date? }` and removes the
  item from the cached inbox. On replay the server does what it does
  online: it creates the task or note, or appends to the journal, then
  deletes the item. The journal date is today's date when queued.
- A 404 on replay means the item is gone (deleted or filed from another
  device), so the op is done. The new task or note appears after the sync,
  with no local preview, so ids and titles come from the server rules.
- Appending to a journal day bumps its version. An open editor with an
  older version then gets the usual conflict choice, so nothing is lost.

## D-035 — Journal days can be deleted offline
**Status:** accepted
- Delete queues a `journal.delete` op (a 404 on replay counts as done)
  and removes the day from the cached month and its `journal:<date>`
  copy.
- First it drops any queued coalesced save of that day
  (`LocalDb.dropMerged`). Otherwise writing the day again would update
  that older outbox slot in place, and it would replay before the delete,
  which would then wipe the new text. The new text is saved create-only
  (base 0) after the delete.

## D-034 — Pinning a note is part of its versioned save
**Status:** accepted
- `pinned` joins the note's autosaved fields, so the pin button edits
  the draft like typing does. Online it saves with `expected_updated_at`;
  offline it joins the coalesced `note.save` op. Each version holds one
  write, so a pin can't make a queued text save look like a conflict.
- A pin made on two devices is a conflict like any other edit, with the
  same "use theirs" or "keep mine" choice. Saves queued by older builds
  have no `pinned` field and leave it unchanged.

## D-033 — Quota re-checked after upload; failed blob deletes are retried
**Status:** accepted
- `commit_upload` checks usage again after inserting the metadata. If
  concurrent uploads pushed the owner over the quota, that upload's row
  and blob are removed and it gets `507 quota_exceeded`. Usage can never
  stay over the quota, though a burst may reject an upload that would have
  fitted on its own.
- A failed R2 delete (after a file delete, or a rolled-back upload) is
  recorded in `blob_orphans` (migration 0020). Each upload and delete then
  retries up to 5 of that owner's orphans. Keys outside the owner's
  `u/<id>/f/` prefix are dropped, never deleted. No cron is used.

## D-032 — Files are read-only offline
**Status:** accepted
- Each folder listing (and the storage usage) is cached at
  `files:<folder>` when it loads. Offline, or with the server
  unreachable, Files shows that copy with a notice. Upload, new folder,
  rename, move, and delete are disabled; queueing them offline would mean
  queueing file bytes, which isn't worth the risk.
- A file whose bytes are already on the device (a downloaded book or a
  saved track, in the `media` store) can be downloaded from that copy.
  Others are marked "not on this device".
- Listings are cached per folder only once opened; nothing is prefetched.

## D-031 — Offline search reads the device cache, labelled as partial
**Status:** accepted
- When the browser is offline, or the search request fails with a network
  error, Search matches the copies already in IndexedDB: the task,
  project, note, event, and habit lists, opened notes (`note:<id>`), and
  journal days and months. Nothing extra is downloaded for it.
- `lib/search.ts` `searchLocal` and `snippet` mirror directory-core: the
  same fields per kind (journal: body only), case-insensitive matching
  per character, title matches first then newest, at most 50 hits.
- Results are marked "from what this device has saved", because the
  cache holds only what this device has loaded (for example, note
  excerpts rather than bodies for notes never opened here).

## D-030 — The library works offline: saved documents and queued progress
**Status:** accepted
- The library list is cached like other lists (`library:last`).
- "Download" saves a document's bytes in the IndexedDB `media` store,
  the same store music uses (D-028's "forget this device" clears it).
  The reader and the PDF opener use the saved copy first, then the
  server. Offline, only saved documents can be opened.
- Reading progress is an outbox op (`library.progress`). It applies
  locally with `applyProgress`, which mirrors the server's rules (percent
  from pages, status changes, finished pins the last page), and replays
  on reconnect. A 404 on replay means the file was deleted, so the op is
  dropped. The last write wins: progress has no version.
- Resetting progress stays online-only.

## D-029 — ePubs are read in-app without a dependency; PDFs wait for approval
**Status:** accepted
- An ePub is a zip of XHTML chapters. `lib/epub.ts` reads the zip with the
  browser's `DecompressionStream`, follows container → OPF → spine, and
  renders a chapter in `<iframe sandbox="">` (no scripts, opaque origin).
  It also strips scripts and inline handlers, inlines the book's styles,
  and maps images to `blob:` URLs. Links between chapters are made inert.
  Zip limits: 5,000 entries, 200 MB uncompressed.
- Progress is chapter n of N, so the server derives the percentage and
  the status as before.
- PDFs need either pdf.js (a large dependency) or serving PDF content
  inline. The latter loosens the user-content sandbox CSP, which is a
  security-policy change. Both need the owner. Until then, PDFs open in
  the browser's own viewer from a blob URL.

## D-028 — "Forget this device" deletes the browser's copy, after a warning
**Status:** accepted
- Settings › account offers "sign out and forget this device". It signs
  out, then deletes the whole `directory` IndexedDB database: caches, the
  saved session, the outbox, and tracks saved offline. If changes haven't
  synced, the confirmation says how many will be lost. Plain sign-out
  still keeps the offline copy.
- **Robustness:**
  - A closed shared connection (another tab upgrading, or a delete) is
    dropped, and the next caller reopens. Before, a stale handle made
    writes fail silently.
  - Upgrades create whatever stores are missing, keyed on what exists
    rather than the old version number, so a database something else
    created empty is completed rather than left broken.

## D-027 — Errors are contained per module and reported to the owner's own log
**Status:** accepted
- Each module renders inside an error boundary keyed by module. A crash
  shows "try again" and "reload app" while the shell and navigation keep
  working. Data lives on the server or in IndexedDB, so nothing is lost.
- Boundary crashes, uncaught errors, and unhandled rejections are posted
  to `/api/v1/diagnostics/errors` (authenticated). The client sends each
  message at most once per 5 minutes and at most 5 reports a minute. The
  server cleans and caps fields and keeps the newest 200 per owner. They
  show in Settings › diagnostics and are logged with `console_warn` for
  `wrangler tail`.
- No third-party monitoring service. Cloudflare's Workers Logs
  (`[observability]` in wrangler config) is free-tier, but enabling it is
  left for the first deploy so the owner can see it.

## D-026 — Accessibility is checked automatically
**Status:** accepted
- The browser e2e audits every module through the browser's computed
  accessibility tree. Interactive controls must have an accessible name,
  images alt text, and each page a heading. A planted unnamed button
  proves the audit works.
- A unit test checks every text colour token against both surfaces
  (panel, sunken) in both themes at WCAG AA (4.5:1), plus button text on
  the accent. To meet it, the light theme's accent, ok, and warn colours
  were darkened slightly (same hues). This is a provisional-token
  adjustment, not a new aesthetic.
- Inputs no longer suppress the global `:focus-visible` outline. A
  "Skip to content" button (first in tab order) moves focus to `<main>`;
  a link would change the hash route.
- Not automated: screen-reader announcements and real-device checks.

## D-025 — Restore is a merge-only import of the export, in small batches
**Status:** accepted
- `POST /api/v1/import/{kind}` takes at most 100 records of one kind. The
  client splits an export into batches (≤ 1 MB each) in dependency order:
  projects, tasks (parents first), notes, journal, inbox, habits, events,
  playlists, links, preferences. Small batches keep each request within
  the Workers Free CPU budget.
- Records keep their ids and timestamps and become the importing owner's.
  A record that already exists (same id, or a journal day with an entry,
  or a link between the same two items) is skipped, never overwritten. So
  restore is safe to repeat and to resume after a failure.
- Every record is validated like an ordinary create. Caps (D-022) apply.
  Subtasks need their parent; links need both ends in the account. Tasks
  whose project is missing are kept, unassigned. Preferences apply only if
  the account has none.
- File contents aren't in exports, so files and reading progress aren't
  restored; the importer says how many files to upload again.

## D-024 — Automations: event-driven rules that run pre-approved JARVIS commands
**Status:** accepted (extends D-016)
- A rule is a trigger and a JARVIS command template. Triggers in v1: a task
  moved to done (optionally in one project), and a new habit check-in
  (optionally for one habit). They fire from the Tasks and Habits routes
  (including offline replays) and from JARVIS completions and check-ins.
- **Approval:** saving a rule approves its command in advance (it is
  validated by the parser then). Only additive commands may run unattended:
  add task, note, journal, and capture, at most 3 steps. Interactive JARVIS
  writes still need per-plan approval.
- **Safety:**
  - Templates are parsed first and placeholders (`{title}`, `{project}`,
    `{date}`) are substituted into the parsed text fields, so a value like
    `x; capture y` can't add steps.
  - Actions never fire rules, and the allowlist excludes completions and
    check-ins, so there are no chains or loops.
  - Repeats (an already-done task, a re-sent check-in) don't fire.
- **Execution:** rules run in the same request, after the triggering change
  has committed. Failures never fail that request; each rule records its
  last run (ok/failed + message).
- **Dates:** clients pass their local date as `?today=` on task updates and
  JARVIS execute; otherwise the UTC date is used.
- **Not yet:** scheduled (time-based) triggers. They need a Workers Cron
  Trigger and per-owner time zones; deferred.

## D-023 — Preferences are one validated JSON document per owner
**Status:** accepted
- Settings that should follow the owner across devices, starting with the
  dashboard layout, are stored in `preferences` as one JSON document. Core
  owns the typed shape and validation; unknown stored values are dropped
  when read, so old clients and removed widgets can't break it.
- PATCH is partial and last write wins. Offline changes queue in the outbox
  (`prefs.update`) and replay safely.
- Per-device conveniences (like a remembered filter) stay in the URL or
  IndexedDB, not here.

## D-022 — Lists are never silently cut: caps are enforced when creating
**Status:** accepted
- **Problem:** list queries had fixed `LIMIT`s (tasks 1,000 ordered oldest
  first), but creates didn't check them. Past the limit, new items silently
  disappeared from the app (still in D1 and the export).
- **Tasks:** the list is every open task plus the 500 most recently closed
  (by `completed_at`). Creating more than 2,000 open tasks is refused with
  a clear message. The Done/All views say when they show only recent
  completions.
- **Other modules:** a create past the list cap is refused: notes 2,000
  (raised from 1,000), events 2,000, projects 500, inbox 500, habits 200,
  and files 1,000 per folder (uploads and moves into a full folder).
  Presets already worked this way (50).
- Caps are sized to keep a list response well within the Workers Free CPU
  budget. Pagination is the path to larger datasets and would come with
  sync paging.
- Each check runs one `COUNT(*)` per create, on the existing owner indexes.

## D-021 — Calendar: local wall-clock events, repeats expanded on both sides
**Status:** accepted
- Events store local dates and `HH:MM` times with no time zone, which fits a
  single-owner personal calendar. If shared calendars or travel across time
  zones become requirements, add an IANA zone per event; this would be a
  migration, not a redesign.
- Repeats are a small enum (daily, weekly, monthly, yearly) with an optional
  last date, not RRULE. Monthly on the 31st skips shorter months, and yearly
  on Feb 29 waits for leap years. Deleting a repeating event deletes every
  occurrence; there are no per-occurrence exceptions yet.
- `GET /events` returns events unexpanded. The web client expands any range
  itself, so every month works offline. Core has the same expansion
  (`/events/agenda`, for JARVIS and other clients), and both sides are tested
  with the same cases.
- The calendar shows open tasks with due dates from the tasks cache; it
  doesn't store copies.

## D-020 — Habits: weekday schedules, idempotent check-ins, server-side streaks
**Status:** accepted
- A habit is scheduled on chosen weekdays (stored as a bit mask, Monday = bit
  0). A check-in is one row per habit and local date. `PUT` and `DELETE`
  are idempotent, so offline replays need no client ids beyond the habit's
  own.
- **Streak:** count back from today. A checked day counts. A scheduled day
  without a check-in ends the streak, except today, which isn't over yet.
  Unscheduled days are skipped, but a check-in on one still counts. The
  look-back is 366 days. Core computes it; the web client mirrors the rule to
  update offline, and the shared cases are tested on both sides.
- Dates are the owner's local dates. The server can't know the time zone, so
  it rejects dates more than one day past its UTC date.
- The client loads 366 days of history so it can recompute streaks locally.
  That's fine for a personal dataset; revisit if it grows.

## D-019 — The wiki is notes with `[[title]]` links, not a separate module
**Status:** accepted
- A wiki page is a note. `[[Title]]` or `[[Title|label]]` in a body links to
  the note whose display title (explicit, or the first body line) matches
  case-insensitively. Links can't span lines.
- Outgoing links resolve on the client against the cached notes list, so they
  work offline. A missing target offers "create", which makes a note with
  that title.
- Backlinks are computed on request (`GET /notes/{id}/backlinks`): a LIKE
  pre-filter over at most 50 candidates, then an exact parse in core. Nothing
  is stored, so renaming a note simply changes what links to it, and no
  migration was needed. LIKE is case-insensitive for ASCII only, so
  differently-cased non-ASCII titles can be missed. Move to an index if
  note counts grow.
- Explicit entity links (the `links` module) stay separate: they connect any
  module, while wiki links are text inside a note.

## D-018 — Offline document edits: coalesced, versioned saves and stored conflicts
**Status:** accepted (Notes, Journal)
- **Coalescing:** autosaved edits to one note or journal day made while
  offline (or while other changes are queued) update a single outbox entry
  in place (`merge` key = document key, `rev` bumped). That entry keeps the
  server version the edits started from (`base`).
- **Versioned replay:** saves send `expected_updated_at: base`. Notes created
  offline have no base (their first save overwrites the copy just created).
  A journal day that had no entry uses `0`, which the server treats as
  create only, so a day written on another device is never overwritten
  silently.
- **In-flight edits:** if the entry changed while its save was in flight, the
  replay keeps it and rebases it onto the version it just wrote, instead of
  deleting it. A replay that sees new work queued mid-run goes round again.
- **Conflicts:** a `409 conflict` during replay drops the entry and stores
  `conflict:<doc>` = `{ mine, theirs }` in IndexedDB. The app shows an alert,
  and the editor shows the existing "use theirs / keep mine" banner when the
  document is open (immediately, or the next time it's opened). Nothing is
  merged automatically.
- **Online-only:** pinning, links, journal delete, and inbox triage.

## D-017 — Offline edits through a replayable outbox
**Status:** accepted (Tasks, Projects, Notes list create/delete; Inbox capture and discard)
- **Queueing:** offline changes apply to the local copy immediately and are
  queued in an IndexedDB `outbox` (schema v2), then replayed in order on load,
  on reconnect, and after each enqueue. While anything is queued, new edits
  also queue, so order is preserved.
- **Safe replay:** every operation can be replayed without harm. Creates
  carry a client-generated 32-hex id (the server answers `409 exists` to a
  repeat, which counts as applied). Updates send only the changed fields
  (last write wins per field). Deletes treat 404 as done.
- **Failure handling:** network, 5xx, and 401 errors stop the replay and keep
  the queue. Other 4xx errors drop that change and show a visible "couldn't
  …" message.
- **Documents:** note and journal saves are versioned and coalesced (D-018).
  Inbox triage stays online-only because it creates items in other modules,
  and links need a connection.

## D-013 — Provisional UI until Paper designs land
**Status:** accepted
No `DESIGN_HANDOFF.md` exists yet. New screens reuse the existing `Panel`,
`Button`, and `StatusChip` components and tokens, are marked
`// Provisional screen: awaiting design integration`, and are listed in
MODULES.md › Design status. Business logic stays in `lib/` and hooks so designs
can replace presentation only.

## D-045 — The installed iPhone app opens on Ask (per-device launch route)
**Status:** accepted (owner goal, 2026-10-28: "Make the iPhone Home Screen
app launch directly into JARVIS Ask, while preserving normal Directory
navigation").

iOS launches a Home Screen app at the URL saved when it was installed, and it
ignores manifest `shortcuts`, so the D-044 shortcut doesn't help on iPhone. A
manifest `start_url` of `/#/ask` was rejected for three reasons: it would also
change installed desktop and Android apps, an existing install wouldn't pick
it up, and it can't vary per device. Instead, `lib/launch.ts` runs once before
the first render:
- It acts only in an installed app (`navigator.standalone` or `display-mode:
  standalone`).
- It acts only on a fresh navigation (not a reload or back/forward), once per
  `sessionStorage` session, and only when the URL has no route or `#/home`.
- It moves to the device's choice with `history.replaceState`.

The choice ("Home Screen app opens on": Ask or Home) is per device, in
`localStorage` (`launch:module`). It defaults to Ask on iPhone and iPad and to
Home elsewhere. Browser tabs never redirect. The manifest, service worker,
auth, and backend are unchanged.

## D-046 — Paper design system: one remapped token set, integrated screen by screen
**Status:** accepted (owner goal, 2026-10-28: "Treat Paper as the visual design
source of truth and the existing Directory codebase as the functional source
of truth"). Supersedes D-013 for the shell, Home, and Ask.

- **One styling system.** Directory's token names (`canvas`, `panel`,
  `sunken`, `ink`, `muted`, `accent`, …) were kept and remapped to Paper's
  values for light and night, and the radius scale now follows Paper. So every
  screen changed at once, and there's no second set of tokens or components to
  drift. `Panel`, `Button`, and `StatusChip` now follow the style board.
- **Fonts are self-hosted.** Geist and Geist Mono (OFL) are woff2 files in
  `apps/web/src/assets/fonts`, not npm dependencies or Google Fonts. The CSP
  stays `default-src 'self'`, and the service worker precaches them.
- **Night** follows `prefers-color-scheme` unless the device chooses Light or
  Night (Settings › *this device*; `localStorage`, applied before the first
  render).
- **Accessibility wins over pixel matching.** The tidal gradient starts at a
  deeper periwinkle so white text stays ≥ 4.5:1, and contrast is
  unit-tested for both themes.
- **No inert design elements.** Paper cards with no data behind them (time
  blocks, now playing, bookmarks, tracker) weren't built. "JARVIS suggests"
  uses the existing read-only planner (D-041).
- **Navigation:** the sidebar is grouped (main, Knowledge, Media, System),
  with Settings in the account footer. The phone tab bar is Home, Tasks, the
  JARVIS button (Ask), Projects, and Modules; Modules is a new launcher route
  (`#/modules`) for everything else. ⌘J / Ctrl+J opens Ask.

Screen-specific layouts for Tasks, Projects, Calendar, Habits, and the
desktop JARVIS console wait on Paper access (docs/DESIGN_HANDOFF.md ›
Blocked).

## D-047 — The unified planner: tasks, events, and time blocks on one calendar
**Status:** accepted (owner goal, 2026-10-29: "harmonize tasks, events,
calendar views, and time blocking into a cohesive, reliable, polished
personal productivity system").

- **Three concepts, one source of truth each.** A *task* is work, with its
  estimate (`estimate_minutes`, D-041) and due date. An *event* is a
  commitment on the calendar. A *time block* (`time_blocks`, migration 0023)
  is a scheduled work session, linked to at most one task. A task can have
  many sessions. Totals (estimated, scheduled, actual, remaining, and how much
  is scheduled before the due date) are computed from the rows, never stored.
  Finishing a session doesn't finish its task. Closing a task keeps its
  sessions (history); deleting a task deletes them.
- **Fixed or flexible.** Events default to fixed commitments; existing events
  became fixed. Sessions default to flexible. The flag is a display and
  suggestion rule: suggestions treat every timed item as busy, so nothing is
  ever moved automatically. People can still move anything themselves.
- **Time zones.** Times stay wall-clock values (D-021), plus the IANA zone they
  were made in (`timezone`, nullable; old rows have none and mean "the
  viewer's zone"). The calendar converts entries from another zone to the
  device's zone, and measures durations in real minutes (DST-aware) with
  `Intl`, with no dependency. Repeats expand on local dates, so a 09:00
  weekly class stays at 09:00 across DST.
- **Recurrence stays small (still not RRULE).** Events gain every-N
  (`repeat_interval`), an occurrence limit (`repeat_count`, which the server
  turns into `repeat_until`; skipped dates use up the count), and
  `skip_dates`. Changing one occurrence, or "this and following", is one
  atomic `POST /events/{id}/split` (a D1 batch): skip the date or end the
  series, and optionally create the replacement (a one-off or a new series).
  The replacement's client id makes a replay answer `409 exists`, so
  occurrences are never duplicated. Expansion is bounded to the requested
  range on both sides.
- **Recurring tasks** repeat from the due date. Completing or cancelling one
  creates the next occurrence, with an id that's a fixed function of the
  closed task's id (an odd-multiplier step over 128 bits), inserted with
  `INSERT OR IGNORE`. So reopening and completing again, a replayed request,
  or JARVIS completing it can't create a second copy. The next occurrence
  copies the fields, not the subtasks or sessions.
- **The planning engine runs on the client** (`lib/planner.ts`), like repeat
  expansion (D-021): it works offline, every view uses the same functions,
  and conflict warnings show while dragging. It covers items, overlap layout,
  allocation, conflicts, free-slot suggestions within working hours, and day
  summaries. The server validates and stores data (ownership of the linked
  task is checked in core, and again in the `INSERT … WHERE EXISTS`).
  Working hours are a validated `planner` field in preferences (D-023);
  visible hours, view, and filters are per device (`localStorage`).
- **Edits apply at once and can be undone.** Planner changes are optimistic:
  the list changes first, rolls back if the server refuses, and queues
  offline (D-017; new outbox ops `block.*` and `event.split`). Each change
  shows a notice with Undo (Ctrl/⌘+Z too). Undo replays the inverse change; a
  deleted entry is re-created with its id.
- **Not added:** RRULE, per-occurrence overrides other than "replace with a
  one-off", external calendars, recurring sessions, auto-scheduling, and
  paid AI. Blocks don't cross midnight (an entry ending at midnight uses
  `24:00`). Estimates still max out at 1,440 minutes (a CHECK constraint in
  0021; widening it would need a table rebuild).

## D-048 — JARVIS 2.0: a conversation over typed, previewed, revalidated plans
**Status:** accepted (owner goal, 2026-10-29: "a natural-language,
context-aware, multi-step AI assistant", free tier only, with every change
previewed and approved).

- **Hybrid understanding.** The deterministic parser goes first and handles
  the direct commands, now including scheduling ("find 4 hours for the
  essay by Friday", "make time for my assignments", "rearrange my
  afternoon", "what's unscheduled", "what did I forget", "undo that", "from
  now on …"). What it doesn't understand goes to the optional OpenRouter
  `:free` model (D-043; a paid id leaves AI off). The model never gets a
  database, SQL, HTTP, or files. It can request up to `MAX_LOOKUPS` (6)
  read-only, owner-scoped lookups per round, through at most `MAX_ROUNDS`
  (3) calls per turn, each counted against `JARVIS_AI_DAILY`. Then it must
  propose typed actions (at most 8), ask one question, or answer. Its reply
  is strict JSON; malformed output gets one correction, then falls back.
  Timeouts (`JARVIS_AI_TIMEOUT_MS`, default 12 s), rate limits, and outages
  fall back to direct commands and say so. There is no offline NL reasoning.
- **Minimal, untrusted context.** The model sees short handles (`t3`, `b7`),
  never ids. Stored text (titles, notes) reaches it clipped and quoted as
  DATA, with `<`, `>`, and `|` replaced. Handles that weren't shown to it are
  rejected. Its actions become the same `Command`s the parser makes, which
  are resolved against the owner's data, previewed, and approved. A model
  can never run a change, change preferences silently, or skip approval.
- **Plans** are stored, versioned objects: steps with typed commands,
  risk (read, write, destructive), dependencies (`after`), notes, results,
  and the reversal record (`undo`). They expire after 10 minutes. Read-only
  plans run at once; anything else waits for approval. At approval, steps
  can be left out (`skip`); a kept step that needs a left-out one is
  refused. Execution runs exactly the stored plan, rechecking ownership,
  versions, and clashes per step. A changed item fails its step instead
  of being overwritten. Steps are idempotent by id, so retries and double
  taps can't duplicate. A failure stops the plan, and the result says
  truthfully what ran (*partly done*).
- **Undo** comes from the persisted results, not the model's memory. A
  reversal is itself a previewed plan. It refuses items edited since, and a
  plan can be undone once (`reversed_by`). A correction records the plan it
  replaces (`revises`), and the replaced plan can't run.
- **Conversation state** (`jarvis_conversations`, migration 0024) is
  bounded and expires after 30 minutes. It holds recent items, the list
  just shown, checked screen context, the last 6 turns (clipped), the pending
  plan, and an open question. Rows are owner-scoped on read and write.
  Client screen ids are hints and are verified server-side.
- **Preferences** (`preferences.jarvis`): avoid-after, breaks, default task
  length, daily cap, and earliest-first. They are explicit, editable in
  Settings, removable, and used by the deterministic scheduler. Only "from
  now on / always / never" proposes changing them, as an approved step.
- **UI:** Ask on `/jarvis/chat` reuses the existing components (D-013, no
  new Paper design). It has plan cards with step toggles, choices,
  retry, undo, links, and voice as before. Settings gains *jarvis
  scheduling*.
- **Not added:** paid models or fallbacks, streaming, model-written
  preferences, delete-task tools, and offline NL. Auth and security headers
  are unchanged; the microphone policy stays an owner decision (D-044).

## D-049 — Reminders and shared categories

Status: in progress (2026-11-01). Owner brief: *Directory Reminders & Shared
Task Categories v1.0*. Tasks, reminders, categories, the calendar, and JARVIS
stay separate modules that refer to each other. This entry grows one section
per slice.

### Categories (slice 1)

- **Model.** A category has an id, a name (≤ 40 characters, unique per owner
  ignoring case), a colour (`#rrggbb`; `#rgb` is expanded; default
  `#3b3fa8`), and an optional icon (≤ 8 characters, e.g. an emoji). At most
  200 per owner. Categories are independent of projects.
- **Normalized tables** (migration 0025): `categories` and
  `task_categories` (task, category, owner, position). The `tasks` table and
  the `Task` JSON are unchanged, so older clients keep working. Reminders
  get their own join table in their migration.
- **Assignment** is a whole-set replace (`PUT /tasks/{id}/categories`): at
  most 12, deduplicated, and every id must belong to the caller (`400`
  otherwise). The D1 insert also checks the owner in its `SELECT`, so a
  foreign id can never be attached. A replace is idempotent, which makes
  offline replays safe.
- **Deleting** a category removes only its assignments. Deleting a task
  removes its (and its subtasks') assignments. Both are explicit statements in
  the same D1 batch, with no reliance on cascades.
- **Reads.** `GET /categories` returns the categories and every task
  assignment in one response; the web caches it as `categories:last`
  (each category with its `task_ids`).
- **Offline.** `category.create/update/delete` and `task.categories` ops
  join the outbox (D-017). A replayed create is `409 exists`, and a category
  set for a deleted task is `404`; both count as done.
- **UI** (provisional, D-013): Tasks gains a category filter (all, none, or
  one), a *group* toggle (an item with several categories appears under
  each; uncategorised last), coloured chips in each row's meta line, a picker
  in task details with inline create, and a *categories* panel to rename,
  recolour, set an icon, or delete (with confirmation).
- **Export** includes `categories` and `task_categories`. Restore does not
  import them yet.

### Reminders domain (slice 2)

- **Separate records.** Reminders have their own tables (migration 0026,
  schema v26): `reminders`, `reminder_lists`, `reminder_categories`,
  `reminder_occurrences`, and `reminder_history`. A reminder may refer to a
  task or project; deleting one clears the link in the same batch and the
  reminder stays. A list delete keeps its reminders (they lose the list);
  a category delete drops only its assignments.
- **One record per series.** `due_date` is the current occurrence (the
  cursor); the occurrence id is `<id>:<date>` (`<id>:-` when undated).
  Resolved occurrences (`completed`, `missed`) are rows keyed by
  (reminder, date), so replays are idempotent. Every action appends a
  history line (completed, uncompleted, snoozed, missed).
- **Time.** Dates and times are local to the reminder's IANA zone. Core
  converts with a `ZoneClock` trait; the Worker implements it with the
  runtime's `Intl.DateTimeFormat`. An ambiguous fall-back time takes the
  first instant; a spring-forward gap moves forward. Unknown zones are `400`.
- **Recurrence:** daily, weekly (weekdays), monthly, yearly, every *n* (≤ 999),
  optional end date. Month ends clamp (31 Jan → 28/29 Feb). The rule is
  re-anchored when the date, rule, or advance mode changes. **Advance**
  `calendar` (the next date of the rule) or `completion` (the next date after
  the day it was done).
- **Missed occurrences:** `one` (default; the overdue one is recorded missed
  once the next one starts), `skip` (recorded missed at the end of its day),
  or `each` (the cursor waits; later completions are kept in
  `completed_ahead` and `backlog` counts the rest).
- **Alerts:** up to 5, `before` (minutes ≤ 28 days before the due time, or
  09:00 for a date-only reminder) or `at` (a time, ≤ 28 days before). Default:
  one at the due time (timed) or 09:00 (date-only); none when undated.
  Unscheduled reminders never notify.
- **Snooze** applies to the current occurrence only (minutes, an instant, or
  09:00 tomorrow, ≤ 1 year); a stale occurrence is `409 stale`. It is cleared
  by a reschedule. Overdue stays overdue until completed.
- **Concurrency.** Every write is version-checked. A PATCH with
  `base_version` merges per field (`field_versions` records when each field
  last changed); only a real overlap is `409 conflict` with the current
  record and the fields. The D1 save is one batch; its dependent statements
  run only if the version-checked update took (a per-save `write_id`).
- **Delete** is soft (`deleted_at`; restore with `POST …/restore`); deleting
  an already-deleted reminder purges it. Nothing purges automatically.
- **Task link.** With `complete_with_task`, completing the linked task
  completes the reminder's current occurrence. One way only: completing a
  reminder never touches the task, so there are no loops.
- **Privacy.** Logs carry error kinds, never reminder text. The scheduler
  query (`due_for_scan`) reads across owners by design, but every save is
  scoped to the reminder's own owner.

### Reminders UI and offline (slice 3)

- **Screen** (provisional, D-013; `modules/Reminders.tsx`, built from the
  Tasks rows and panels): smart views Today (due today or earlier), Scheduled,
  All, Flagged, Completed, and Deleted; a list filter (all, none, or one), a
  category filter, sort (due, priority, title, newest), and search. Completed
  reminders are hidden by default; a search also finds them (not deleted
  ones, except in Deleted). Quick add takes a title and an optional date and
  time. Rows show the complete check, flag, priority marks, due or overdue,
  snooze, repeat, list, categories, and checklist progress, with an inline
  snooze menu (10 min, 1 hour, tomorrow 09:00, or a custom time). Details
  edit every field (alerts from presets, repeat, advance and missed policy,
  list, categories, priority, flag, checklist, links, project, task with
  *complete with task*) and show the history. Deleted reminders can be
  restored or deleted for good (with confirmation). Deep link:
  `#/reminders?reminder=<id>`.
- **Home** gains a *Reminders* widget (overdue first, then the next 7 days;
  complete, snooze, open). The widget id `reminders` joins the server
  allowlist and the default layout; saved custom layouts are unchanged.
- **Offline** (D-017): reminder and list changes join the outbox as ops.
  *Complete* and *snooze* name the occurrence (its date), and snooze is
  queued as an absolute instant, so a replay after the series moved on (or
  after a notification action) can't hit the wrong occurrence. Edits carry
  `base_version`; within one replay later edits of the same reminder build
  on the version just written. A queued delete checks first, so a replayed
  soft delete never purges. A `409 conflict` or `stale` shows the server's
  copy and why; a replayed rejection is reported in words. The client
  mirrors the core's recurrence and zone rules for optimistic updates; the
  server's answer replaces them.
- **Honesty:** offline, the screen says that notifications need the server.

### Notifications (slice 4)

Guide: docs/NOTIFICATIONS.md.

- **Web Push, payload-free.** Pushes carry no body, so there is no RFC 8291
  encryption and no per-device keys to store. The service worker wakes,
  calls `POST /notifications/claim {endpoint}` with its session cookie, and
  shows what comes back (title, time-only body, deep link). The reminder
  text never passes through a push service. Trade-off: a signed-out device
  shows a generic "open Directory" notification.
- **VAPID** (RFC 8292): an ES256 JWT signed in core (with the `p256` crate core already uses for passkeys; no
  new dependency), one per push-service origin per run. The
  private key is the `VAPID_PRIVATE_KEY` secret; the public key is derived
  and served by `/notifications/config`. `VAPID_SUBJECT`, or else the first
  https origin. No key: notices are recorded `not_configured`, and Settings
  says push isn't set up.
- **Durable state** (migration 0027, schema v27): `push_subscriptions`
  (per device, per owner), `notification_log` (a *notice*: one logical alert,
  unique per owner, reminder, occurrence, and slot, written in the reminder's
  save batch), and `notification_deliveries` (one per notice and device,
  unique). Inserts are `INSERT OR IGNORE`, so a replay or an overlapping cron
  run can't make a second logical alert or a second push to a device.
- **Scheduler.** A `* * * * *` cron (Workers Free) runs the reminder scan,
  then dispatch (each due notice is re-checked against the reminder now:
  resolved, stale after 12 h, superseded, no devices, or fan-out), then sends.
  Batches are capped (50/50/25) for the CPU limit; the rest waits a minute.
  Browser timers are never the authority. Every query is scoped by the
  notice's own owner; deliveries join their subscription by id *and* owner.
- **Honest states.** 2xx is `accepted`, not delivered; only a claim makes it
  `shown`, and the notification's buttons record opened, completed,
  snoozed, or dismissed. 404/410 → `expired` and the subscription is deleted;
  429, 5xx, or a network error → retry with backoff (1, 2, 4, 8 min, 5
  tries); 401/403 → `failed` (key mismatch). History keeps 30 days.
- **Endpoint allowlist.** Only known push-service hosts, HTTPS on the default
  port, ≤ 1024 characters, so registration can't aim the Worker's fetch
  anywhere else (SSRF). Local smoke adds a mock origin through
  `DIRECTORY_PUSH_TEST_ORIGIN`, which is never set in deployed config. A
  claim for someone else's endpoint returns `[]`, not `404`, so endpoints
  can't be probed. Endpoints are never returned to the browser.
- **Actions.** Complete and Snooze 10 min call the normal reminder routes
  for the notification's occurrence, so a stale action is `409` and opens the
  app instead. Other snooze lengths are in the app (iOS shows at most two
  actions, and some platforms none). A test notification is limited to one
  per 30 s.
- **Devices.** Up to 20 per owner; re-registering an endpoint renews it (and
  moves it to the signed-in owner). `pushsubscriptionchange` re-registers.
  iOS gets Web Push only from the Home Screen app; Settings explains this.
- **Local cron trigger:** `wrangler dev --test-scheduled` exposes
  `/cdn-cgi/handler/scheduled` (the legacy `/__scheduled` is caught by the
  static-asset routing, since only `/api/*` runs the Worker first).

### Calendar, projects, JARVIS (slice 5)

- **Calendar** shows only scheduled reminders (a date; a time places them
  in the grid, otherwise all-day), marked 🔔 in their own tone, with a
  *Reminders* filter. Recurring reminders expand to their occurrences in
  the visible range. Clicking one opens `#/reminders?reminder=<id>`.
  Reminders are never inputs to time blocking or "find time": the planner
  only reads tasks, events, and blocks.
- **Projects** list a project's open reminders (*reminders · N*), each
  linking to the reminder.
- **JARVIS** (deterministic parser only; the free model has no reminder
  actions yet): "remind me to … [date] [at time] [every …]", "remind me in
  N minutes/hours …", "remind me to follow up on this project in three
  days", "show my overdue / today's / upcoming reminders", "find my …
  reminder", "snooze my … reminder for an hour / until tomorrow", "mark my
  … reminder as complete", "move my … reminder to Friday at 9", "add
  School and Important to my … task" (creates missing categories), "create
  category …", and "remind me about task deadlines this week". "remind me
  to" now makes a reminder, not a task.
- **Same approval and undo rules as D-048.** Listing runs directly; every
  change is a plan step the user confirms, with an undo op (delete the new
  reminder, reopen the completed occurrence, restore the previous fields
  or categories) that refuses if the item changed since. Ambiguous names
  ask; a past time on a non-repeating reminder asks for another; no date
  is allowed and the plan says it won't notify.
- **Deadline reminders** are proposals: at most 10 open tasks due by the
  date and not already covered by an open linked reminder, each with the
  task and its project linked and *complete with task* on. Nothing is
  created until confirmed.
- **Zone.** Ask sends the device's IANA zone (`zone`); new reminders use
  it. Without one they use UTC and the plan says so. The zone is only a
  label validated for shape; the zone clock resolves it.
- **Neglect nudge.** Lists gently ask about reminders overdue for more than
  7 days (complete, snooze, or reschedule). No automatic briefings.

### Conflict recovery (slice 6)

- **No silent loss.** A queued or online reminder edit that clashes with
  another device's edit of the same fields (`409 conflict`, with the
  current record) is split: the fields that don't clash are saved at once
  (based on the server's version), and this device's values for the
  clashing fields are kept on the device (IndexedDB,
  `conflict:reminder:<id>`) instead of being dropped. Before this, the
  whole edit was dropped with a message.
- **Stale occurrence actions** (a queued snooze or reopen for an occurrence
  the reminder has since moved past, `409 stale`) are kept the same way,
  one per action and occurrence. A completion of a passed occurrence is
  already accepted by the server and recorded against that occurrence.
- **Reminders › sync conflicts** lists each one: for fields, a table of
  this device's and the other device's values (in words) with *use this
  device's* / *keep other device's*; for actions, *apply to the current
  one* / *discard* (a snooze whose time has passed can only be
  discarded). The other device's version stays in effect until the owner
  chooses. Choosing *mine* sends a normal edit based on the version shown,
  so a further clash is kept again rather than overwriting blindly.
- A newer field conflict for the same reminder adds to the stored one
  (union of fields, newest value per field). Stored conflicts are
  per-device and never leave it; they hold the same data the device
  already caches.

## D-050 — Personal digital home redesign: shell, shortcuts, device settings
**Status:** accepted (owner goal, 2026-11-03: redesign Directory as a calm,
retro, accessible "personal digital home" without approval checkpoints;
palette and typography preserved). Builds on D-046. Paper Desktop was not
running, so the redesign was done directly in the UI and recorded in
DESIGN.md.

### Shell (slice 0)

- **Icons, not glyphs.** An authored SVG set (`components/icons.tsx`,
  24-px grid, 1.6 stroke) replaces the text glyphs in the sidebar, Modules,
  and tab bar.
- **Navigation:** sidebar groups are main, Plan, Write and read, Listen,
  System. The phone tab bar is Home, Tasks, JARVIS (raised), Calendar,
  Modules: Calendar replaces Projects because the day's schedule is the
  most used planning view on a phone. Projects stays one tap away in
  Modules.
- **Sync status** is one always-visible indicator (Synced, Syncing…,
  N pending, Offline, Server unreachable) with a popover for detail,
  replacing the row of status chips.
- **JARVIS side panel** (desktop ≥ 1024 px): the Ask conversation in a
  slide-out drawer, toggled from the header or Ctrl/⌘+. ; below 1024 px the
  toggle opens the Ask screen. Its open state is per device.
- **Shortcuts** come from one list (`lib/shortcuts.ts`) that drives both the
  handler and the searchable help dialog (`?`). They never fire while typing
  in a field (except chords), never replace a browser default, and show ⌘/⌥
  on Apple keyboards. Sequences use `g` then a letter.
- **Device settings** (`lib/device.ts`, `localStorage`): density, interface
  sounds (off by default), music volume, crackle on/level, JARVIS panel,
  calendar split. Per device, never synced, safe defaults on bad data.
- **Sentence case.** Panel titles and status labels are sentence case;
  mono is kept for data. The browser e2e text match is case-insensitive.

### Budget (slice 2)

- **Records on the server, figures on the device.** Migration 0028
  (schema v28) adds `budget_settings`, `budget_accounts`,
  `budget_categories`, `budget_transactions`, and `budget_templates`,
  all scoped by `owner_id`. `GET /api/v1/budget` returns the whole budget;
  balances, totals, category spending, budget progress, and monthly charts
  are computed in `lib/budget.ts`, so they work offline from the cached copy.
- **Money is an integer in minor units** (cents for CAD), with one currency
  per owner (default CAD). Changing the currency relabels; it never converts.
- **Transfers move money between your accounts.** They change both balances
  and are excluded from income, spending, and net. A transfer needs two
  different accounts and has no category.
- **Balances are derived:** opening balance + income + transfers in −
  spending − transfers out. An account that has transactions or recurring
  items can't be deleted (409, "archive it instead"); archived accounts drop
  out of the total and of new-transaction pickers. Deleting a category keeps
  its transactions, uncategorized.
- **Recurring items are templates, not transactions.** Each date stays
  pending until the owner records it (`POST /templates/:id/post` with a
  client id), so totals only include money that moved. Posting is
  idempotent (replay → 409 `exists`, treated as success by sync). Monthly
  dates keep their anchor day (31 → 28/29 Feb → 31 Mar).
- **CSV import is previewed first.** Rows are matched by column name
  (date, amount or debit/credit, type, payee/description, category, account,
  note, id); without a type column the sign decides. Every row shows as new,
  duplicate (same id, or same date, type, amount, payee, and account), or an
  error before anything is saved; duplicates are skipped unless the owner
  ticks the box. The server inserts with `INSERT OR IGNORE` in chunks of
  100, so a retried import never doubles. Export writes the same columns and
  guards spreadsheet formulas.
- **Every change works offline** through the sync queue (`budget.*` ops).
- **Charts have tables.** Each chart has a "Show as a table" disclosure with
  the same numbers.
- **Not included, on purpose:** bank connections, paid financial APIs,
  investment advice, multiple currencies. The budget is **not yet in the JSON
  export/restore**; the CSV export covers transactions (follow-up).
- Shortcuts: `g m` opens Budget; Alt+M adds an expense (Alt+E was avoided:
  it opens the browser menu in Chrome and Edge on Windows). The sidebar
  group "Listen" becomes "Money and music".

### Vinyl player (slice 3)

- **The turntable is tied to real playback.** `components/Turntable.tsx` is
  a drawing (hidden from assistive tech). The record turns only while the
  audio element is playing, and the tonearm follows the position in the
  track. Under reduced motion the record and arm stay still and the music
  keeps playing. Every control is an ordinary button or slider: play/pause,
  previous, next, seek (`aria-valuetext` "0:12 of 3:04"), and volume.
- **One player.** The Music screen ("now playing"), the Home mini-player
  widget, and the player bar share `PlayerProvider`'s single `<audio>`. The
  position lives in its own context, so only the parts that show it
  re-render.
- **Crackle is synthesized on the device** (`lib/crackle.ts`: a low-passed
  hiss plus random pops in a 4-second Web Audio loop). It needs no files and
  no network. It is off by default, has an intensity slider (capped well
  under the music), and plays only while music plays. It stops on pause,
  close, or track end. The audio context is created inside the press of
  play, so nothing sounds before the owner interacts. It is separate from UI
  sounds.
- **Volume, crackle, and its level are per-device** (`lib/device.ts`). iPhone
  Safari ignores page volume, and the screen says to use the side buttons.
- **Local files are honest.** "From this device" plays picked files from
  memory without uploading them, marked "this session only"; a reload forgets
  them. To keep a track, the owner uploads it (Files, then "Save offline").
- **Home widgets:** `budget` (this month's spent, income, net, and any
  over-budget categories) and `music` join the dashboard widget list (core
  `WIDGETS`, and the default layout after Recent notes). Existing saved
  layouts are unchanged; the owner adds the widgets from Customize.
- No streaming services, embeds, or bundled music.

### Habits grid (slice 4)

- **Each habit gets a 20-week contribution grid** (Monday at the top, the
  current week last; it fits a phone). Days have distinct states that differ
  in shape, not only colour: done (filled accent), missed (a scheduled past
  day without a check-in: red outline), rest (an unscheduled day: faint
  fill), today still open (dashed accent outline). Days before the habit was
  created and future days are blank, so a new habit never starts in debt.
  A checked unscheduled day counts as done.
- The grid is a picture with a summary label ("12 of 30 scheduled days
  done"); the week of tap targets above it stays the control, and a key
  explains the states.
- **Quiet celebrations:** "All done for today." when every habit due today
  is checked, a short word at streak milestones (7, 30, 100, 365 days), and
  the "done" UI sound (off when UI sounds are off). No confetti, no streak
  shaming.
- Day states are computed in `lib/habits.ts` (`dayState`, `gridWeeks`,
  `completion`) from the cached check-ins, so the grid works offline.

### Calendar split view (slice 5)

- **Split with tasks** (desktop and wide tablets, 1024 px and up): a tasks
  pane beside the calendar, remembered per device (`splitCalendar`). Open
  top-level tasks are grouped by due date: overdue, due today, next 7 days,
  later, no due date (`taskAgenda` in `lib/planner.ts`).
- **Due dates stay distinct from scheduled work.** Each task shows "Due …"
  (the deadline) and, separately, its planned time ("1h of 2h scheduled" or
  "No time planned"). Deadlines on the grid stay ◆ markers; sessions stay
  blocks.
- Tasks move to the calendar by drag, or by Place (then a time; keyboard and
  touch) and Suggest times, the same paths as Unscheduled. The pane replaces
  the default Unscheduled panel while split; Unscheduled is still a button
  away. Completing from the pane uses the normal task update (works offline).
- The month, week, and day views, time blocks, overlap lanes, all-day row,
  now line, keyboard and touch create/move/resize, and remembered visible
  hours come from D-047 and are unchanged.


### Home at a glance and widget sizes (slice 1 polish)

- Under the greeting, one line answers "what now": the next (or current)
  timed event today, how many tasks are due today, and how many tasks and
  reminders are overdue, or "Nothing else scheduled or due today." It reads
  the same cached lists as the widgets, so it works offline (`lib/home.ts`).
- Widgets can be full width or half width (md and up), as well as reordered,
  hidden, and added, all with buttons (no dragging needed). Sizes are saved
  with the layout as an optional `dashboard.wide` list; core checks each
  entry is a known widget listed once and keeps only shown widgets. Layouts
  saved before this have no sizes and get the defaults (capture and modules
  full width). No migration: preferences are one JSON document.
- Home buttons are in sentence case (Customize, Done, Reset to default, Hide).


### Consistency pass (slice 6)

- Every remaining screen except Library: button labels start with a capital
  (sentence case), "retry" reads "Try again", and JARVIS is spelled in
  capitals. Text after a number stays lowercase ("+3 more", "12 pts").
- "Provisional" markers are gone from the code; docs/MODULES.md › Design
  status records which screens were redesigned (D-050) and which got this
  pass. Layouts and behaviour are unchanged, so no new aesthetic is invented
  (D-013 still applies to screens without a design).
- Library and its reader were excluded, as the brief asked.
## D-051 — Refocus: a shared home for a couple, with Claude or ChatGPT as the assistant
**Status:** accepted (owner, 2026-12-02). Supersedes D-001's "one owner per
deployment" assumption in docs/SECURITY.md once slice 1 lands, and replaces
JARVIS as the assistant (D-042, D-043, D-048). The owner approved the
auth and security changes below; each slice still records its details here.

### Goal

Directory becomes a planning home for two partners, including long distance,
that Claude or ChatGPT can use as a personal assistant through an MCP
connector, using the partners' own subscriptions.

### People and sign-in

- **Two members per deployment** (the owner and one partner). Each has their
  own passkeys. The partner joins through a single-use invite link that the
  owner creates in Settings (short expiry, hashed at rest, revocable). The
  setup token stays the first-run path only.
- **Remember me** on sign-in: the session lasts one year from last use
  (sliding), instead of 30 days sliding with a 90-day cap. Without it the
  current policy applies. Every session stays revocable in Settings. An
  installed iPhone app and Safari keep separate cookies, so each signs in
  once.

### Sharing

- **Private or Shared on every item**, chosen per item with a toggle. Shared
  items are visible to the partner in full; a private calendar item shows to
  the partner only as busy time.
- **Default for new items**, per person, in Settings: Private or Shared.
  An optional **lock** makes every new item use the default and hides the
  per-item toggle until unlocked. The lock never changes existing items.
- Records keep their `owner_id`; access becomes "mine, or shared with my
  household". Every query is still scoped through the `Principal`.

### Coordination and long distance

Both calendars side by side, free time for both, tasks assigned to either
partner, notifications on shared changes, a home time zone per person shown
together, visits with countdowns, and a "both awake" call finder.

### Chat between partners

A built-in conversation with item links, push notifications, and offline
queueing. To stay on the free tier it polls while open; real-time delivery
is a later option.

### Assistant

- **MCP server** on the Worker (`/mcp`), with OAuth sign-in per partner and
  read-only or read-and-write scopes. Tools cover the agenda, free time,
  search, and creating or changing items. Writes keep JARVIS's rules: typed,
  revalidated, logged, and undoable.
- **Claude** (custom connectors: Free with one connector, Pro, Max; mobile
  included) and **ChatGPT** (custom connectors; plan support to be verified
  before it is documented as working).
- **No AI inside Directory.** Consumer subscriptions can't be used from a
  third-party app, so the Ask button hands off to the Claude or ChatGPT app
  with the connector attached. An in-app API-key mode was offered and
  declined (paid service).
- **JARVIS:** the console and the OpenRouter model are removed from the UI.
  Its plan, validation, and undo code is reused by the MCP write tools.

### Order

1. Members and sign-in (invite, remember me). 2. Sharing. 3. Coordination.
4. Chat. 5. MCP read tools. 6. MCP write tools and the Ask hand-off, JARVIS
UI removed. 7. Long-distance extras.

### Slice 1a: Remember me (done)

- Migration 0029 (schema v29) adds `sessions.remember`. Setup and sign-in
  take `remember`; a remembered session expires one year after last use,
  with no absolute cap. Others keep 30 days sliding with a 90-day cap.
- The cookie's `Max-Age` used to be fixed at sign-in, so the browser
  dropped a session the server would still have honoured. `GET /auth/session`
  (called on every app start) now re-sends the cookie with the current
  expiry.
- The checkbox is on by default, with a note to leave it off on shared
  devices.

### Slice 1b: Partner invite (done)

- Migration 0030 (schema v30): `households`, `household_members`
  (`UNIQUE (household_id, role)`: one owner, at most one partner), and
  `household_invites`. The existing owner is backfilled into a household
  `home-<owner id>`; new owners get one in the same transaction as setup.
  `auth_challenges` is rebuilt (its rows live five minutes) to allow the
  `join` purpose and an `invite_id`.
- Core `identity::household`: create, list, and revoke invites (owner only),
  begin and finish join, list members, remove the partner. Typed errors
  `OwnerOnly` (403), `PartnerExists` (409), `InviteInvalid` (410, the same for
  unknown, used, revoked, and expired so a link can't be probed).
- A new invite revokes the unused one, so a lost link is fixed by making
  another. The join claim, user, membership, and passkey are one D1 batch;
  every insert requires the claim, so a lost race writes nothing.
- Removing the partner keeps their user row and data (private to them) and
  deletes their passkeys, sessions, and device tokens. The owner can invite
  again afterwards.
- Web: Settings › Partner (invite, copy the link once, cancel, members,
  remove with a confirm) and the `#/join?invite=…` screen (name, passkey,
  Keep me signed in). A browser that is already signed in is told to use
  another browser.
- Found while testing: on tablets (768–1023 px) Calendar's Unscheduled sheet
  covered the grid with no way to close it, and opened on load. It now
  starts closed below 1024 px and has a close button there. The browser
  e2e had two test bugs (returning a DOM node through CDP; a teardown that
  stopped the dev server twice), both fixed; the Planner step had failed
  because of the tablet sheet on later weekdays.

## D-052 — Together: sharing by proposal, approvals, and the slices after it
**Status:** accepted (owner brief, 2026-12-08). Refines D-051's sharing
section: a shared item is not freely editable by both partners; changes to
it are proposals the other partner confirms. Replaces D-051's order from
slice 2 on.

### What can be shared

- **Shareable kinds:** calendar events, tasks, budget categories (a budget
  with its limit), budget expenses, budget goals, and files (audio for
  Listen Together). Notes, journal, habits, projects, reminders, and the
  inbox stay private: they have no share control, and no route exposes them
  to the partner.
- **Existing records stay private.** Sharing is a row in `shares`
  (migration 0031); nothing is backfilled.
- **Busy time.** The partner sees each of your private events only as a
  busy interval (start and end, no title, place, or notes), computed on the
  server.
- **Hidden fields.** When sharing, the owner can leave out optional fields
  (an event's notes or place, a task's notes). Shared reads strip them on
  the server.

### Proposals

- These need the other partner's confirmation: **sharing** a private item
  (the recipient sees only the snapshot of the fields being shared until
  they accept), **unsharing**, **creating** a shared item (a shared event,
  task, expense, or goal, including a proposed time slot), **editing** or
  **deleting** a shared item, **reassigning** a shared task, and budget
  changes to shared budget items.
- Immediate (no approval): comments, chat, and checking a shared task off
  (or reopening it).
- The confirmed item is untouched while a proposal is pending. When the
  owner edits or deletes their own shared item through the normal module
  route (app, offline replay, MCP), the server records an update or delete
  proposal instead and answers `202` with the unchanged item and a
  `Directory-Proposal: <id>` header, so every client keeps its response
  shape.
- **Decisions:** the recipient accepts, declines, or counters (a counter is
  a new proposal back to the proposer; the original becomes `countered`);
  the proposer can withdraw. Every proposal row is kept as the audit log
  (who proposed, who decided, when, the result).
- **Stale:** each proposal records the item's version (`updated_at`) when it
  was made. If the item changed before acceptance (another accepted
  proposal, a check-off), accepting answers `409 stale` and the proposal is
  closed as `stale`.
- **Atomic and retry-safe:** accepting claims the proposal
  (`pending → applying`) with one conditional update, so it is applied at
  most once even under concurrent accepts. Every apply step is idempotent
  (a created item takes the proposal's id, so a retried create answers
  `exists`; share rows are upserts). An accept that finds an already
  accepted proposal returns it; one that finds an `applying` proposal older
  than a minute (a Worker that died midway) finishes it, treating a version
  that already moved as applied. Validation runs again at apply time; a
  failure closes the proposal as `failed` with the message.
- **Assistants never approve.** MCP and device tokens may create proposals
  but cannot accept, decline, or counter: only the partner, in a signed-in
  session, decides.
- Removing the partner deletes the household's share rows and withdraws
  pending proposals, so a later partner never inherits earlier shares.

### Coordination

- Tasks can be assigned to either partner (or left to both); the assignee
  lives on the share row.
- Each member has a home time zone (`household_members.timezone`, set from
  the device on first use and changeable in Settings). Times for both
  partners are shown in each partner's zone.
- **Gap matching:** given a duration and range, the server finds times when
  both are free (no events, private ones counted as busy) inside each
  partner's waking hours (08:00–22:00 local by default) and returns them in
  both local times. Either partner can propose one as a shared event; the
  event is created once, on acceptance.

### Later slices of this brief

Redesign (bento dashboards, per-user layouts), budget sharing (goals,
splits, settlement), remote MCP with OAuth replacing JARVIS, partner chat
and comments, and Listen Together each record their details below as they
land.

## D-053 — Shared budget: goals, splits, settlement, and what a partner sees
**Status:** accepted (owner brief, 2026-12-08). The budget slice of D-052.

- **Each partner keeps their own budget.** Accounts, balances, recurring
  templates, and every unshared record stay private. Accounts and templates
  can't be shared at all.
- **Goals** (migration 0032, `budget_goals`): a name, a target, what's saved,
  and an optional date. They're private until shared, like any budget record.
- **What sharing shows** is a projection that the server builds:
  - An expense shows its amount, date, payee, note, split, plan link, and
    category name. Its account ids never appear. The owner may leave out
    the note (left out by default in the app) or the payee.
  - A category shows its limit and this month's spending. With **summary**
    detail (the app's default), that's all. With **full** detail it also
    lists this month's transactions in that category, as date, amount, and
    payee only.
  - A goal shows itself.
- **Splits.** An expense can carry `split`, the partner's share in minor
  units (0..amount, expenses only). The app offers Half or a custom amount.
  A `plan` field links the cost to a plan item (`event:<id>` or `task:<id>`).
  Both live on the transaction, so once it's shared, changing them is a
  proposal like any other edit.
- **Balance.** `GET /together/ledger` adds up the shared expenses that have a
  split: what the partner owes the caller minus what the caller owes, less
  recorded payments. Unshared expenses never count.
- **Manual settlement.** Only the partner who is owed records a payment
  (`POST /together/settlements`, from = partner, to = caller). Because it
  only lowers what they're owed, it needs no approval. A client id makes it
  retry-safe. No money moves; the app is a ledger only.
- Changes to shared budget items through `/budget` return `202` with the
  owner's own full record (not the projection), so a cached copy stays whole
  offline.

## D-054 — Dark-first neo-brutalist bento; Mine and Together dashboards
**Status:** accepted (owner brief, 2026-12-08). Supersedes D-013 and D-046's
look for every screen; Paper stays the reference for layout, not for style.

- **Dark first.** A device that never chose a theme gets Night. Light and
  "System" stay in Settings › Appearance, per device.
- **Neo-brutalist surfaces.** Cards (`card`) and buttons (`edge`) get a 2 px
  edge and a hard offset shadow instead of hairlines and soft lifts; headings
  are bold, the greeting black. Colour tokens are unchanged, so the AA
  contrast tests still hold. Everything is restyled through `Panel`,
  `Button`, and the two utilities in `index.css`; no screen has its own style.
- **Bento grid.** Home packs widgets in two columns (three on wide screens);
  a "Full width" widget spans the row.
- **Mine and Together.** Home has a Mine/Together switch (`#/home?view=together`).
  Together is the Together screen's panels as widgets: approvals, partner
  today (busy times only), shared items and sharing, shared costs, and find a
  time. Each partner saves their own layout of each dashboard
  (`preferences.dashboard` and `preferences.together`, validated in core
  against separate widget lists). One partner's layout never changes the
  other's.
- Not done: drag-and-drop (buttons stay, D-050), and a real-iPhone check of
  thumb reach (owed by the owner).

## D-055 — Claude and ChatGPT over MCP, with OAuth per partner
**Status:** accepted (owner goal, 2026-12-08: "Remote MCP with per-partner
OAuth, scoped grants and revocation"). Changes auth policy as the owner asked.

- **One remote MCP server** at `POST /mcp` (Streamable HTTP, JSON responses,
  protocol 2025-11-25, 2025-06-18, or 2025-03-26). Claude and ChatGPT add it
  as a custom connector. No assistant runs inside Directory.
- **OAuth 2.1 inside the Worker**, no third party: discovery
  (`/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server`),
  dynamic client registration (public clients, https or localhost redirects
  only), authorization code with **PKCE S256 required**, rotating refresh
  tokens, and revocation. An anonymous `/mcp` call gets `401` with
  `WWW-Authenticate: Bearer resource_metadata=…`.
- **Consent is a passkey session.** `/oauth/authorize` sends the browser to
  `#/authorize?…`; the partner signs in with their own passkey and sees what
  the assistant can and cannot do. Only a session can approve, list, or
  disconnect (`session_required`). Each grant belongs to one partner.
- **Scopes.** `read`: `GET` on tasks, events, notes, reminders, projects,
  habits, inbox, search, budget, and Together. `write` (opt-in, the partner
  can untick it): also create and edit those items, complete or snooze
  reminders, check off shared tasks, and propose to the partner. Never:
  deletes, files, backups, export, credentials, settings, grants, or
  answering proposals. Assistant approval never replaces partner approval:
  edits to shared things still come back as proposals (202).
- **One enforcement point.** `auth::authenticate` resolves `dmcp_` tokens and
  applies `oauth::allows` (`403 assistant_scope`). Each MCP tool runs as an
  internal REST request with the assistant's own token, so tools and REST
  can't drift apart.
- **Storage** (migration 0033, schema v33): clients, grants, codes (10 min,
  single use), access tokens (1 h), and refresh tokens (90 days), all hashed.
  Disconnecting deletes the grant's tokens and codes at once.
- Not verified here: a real Claude or ChatGPT connector against staging
  (owner, after deploy).

## D-056 — Retire JARVIS and OpenRouter; Ask hands off to Claude or ChatGPT

Status: accepted (owner goal, 2026-12-08). Supersedes the assistant parts of
D-042, D-043, D-044, and D-048.

- **No assistant inside Directory.** The JARVIS console, the Ask
  conversation, the side panel, spoken replies, presets, and the
  `/api/v1/jarvis/*` routes are removed. So is the OpenRouter model call
  (`OPENROUTER_API_KEY`, `JARVIS_AI_*`) and `npm run eval:jarvis`. No paid or
  free third-party model is called any more.
- **Ask Directory** is a handoff: type a question and open it in Claude
  (`claude.ai/new?q=`) or ChatGPT (`chatgpt.com/?q=`). Nothing is sent until
  the person sends it there. The same screen shows the MCP connector URL,
  setup steps, and grants (D-055), so the assistant answers from Directory
  with the partner's own scoped grant.
- **Automations stay.** The deterministic command engine (`JarvisService`)
  still runs automation rules when a task is completed or a habit is checked
  in; the rules moved to Settings.
- **Old JARVIS-only device tokens** stay refused everywhere (`403
  token_scope`). Creating one is refused (`400 token_scope_retired`); new
  tokens are always full. The Apple Shortcut is retired with the endpoint.
- **Data is kept.** Tables (`jarvis_plans`, `jarvis_presets`, conversations)
  and `preferences.jarvis` stay; migrations are append-only. Nothing reads
  the conversation or preset tables any more.

## D-057 — Partner chat and comments on shared items

Status: accepted (owner goal, 2026-12-08).

- **Threads.** `chat` is the partners' conversation; `<kind>:<item_id>` holds
  comments on a shared item (task, event, budget item, file). Only the two
  household members read or write. A comment thread is reachable only while
  its item is shared; after unsharing, its messages stay stored but can't be
  read or counted as unread.
- **Retry-safe sends.** The client picks a `client_id` (8–64 of
  `[A-Za-z0-9_-]`); `UNIQUE(author_id, client_id)` stores a retried send once
  (`201` first, `200` with the stored message after). Bodies are trimmed,
  1–2,000 characters, no control characters except newline and tab.
- **Unread and "seen".** A read marker per person and thread that only moves
  forward and never past the server clock. Sending marks your own thread read.
  A page includes the partner's marker for "Seen".
- **Notifications.** Each new message queues one push notice for the partner
  (`notification_log`, `occurrence = 'message'`) and is sent at once; the
  cron retries. Pushes carry no payload, and the claimed notice says only
  "New message from your partner" with a deep link to the thread. The text
  never reaches the lock screen.
- **Assistants have no access.** `/api/v1/messages` is outside the MCP scope
  allowlist (`403 assistant_scope`): chat is between the two people.
- **Where it lives.** Chat sits at the top of Together; comments open from
  a shared row or the Shared marker in task and event details. Offline
  sends queue in the outbox as `message.send`.
- **Polling, not sockets.** The client polls while the thread is open;
  Durable Objects and WebSockets are not needed for two people.
- Migration 0034, schema v34.


## D-058 — Listen Together: one shared queue, one clock, each device streams its own copy
**Status:** accepted (owner brief, 2026-12-08). The music slice of D-052.

- **What plays.** Only audio files shared with the household (a `file`
  share, proposed and accepted like any other). Either partner can queue,
  play, pause, skip, or remove; nothing private can enter the queue.
- **Streaming.** `GET /api/v1/listen/files/:id/content` streams a shared
  audio file from its owner's R2 object, with Range for seeking. The
  bucket stays private and `/api/v1/files/*` stays owner-only.
- **One session per household** (`listen_sessions`, migration 0035):
  queue, track, playing, and `position_ms` at server time `at`. The live
  position is `position_ms + (now − at)` while playing.
- **Concurrent presses.** Every change carries the `version` it was based
  on; the write is a compare-and-swap. A stale one answers 409 with the
  current session, and the client adopts it instead of overriding.
- **Clock and drift.** Each answer carries the server `now`; clients
  estimate their offset from one round trip. Every second a joined player
  seeks if it is a second or more off, otherwise plays at ±5% speed
  until within 80 ms.
- **Polling, not sockets** (free tier): every 3 s while the panel is open
  and visible. Playback needs a tap ("Join and listen") because browsers
  block autoplay; joining stops the personal player. Volume is local: the
  joined player uses this device's volume (shared with the vinyl player)
  and never touches the session.
- **Online only.** Nothing is queued offline; a shared moment can't be
  replayed later.
- **Assistants** get 403: `listen` is not on the MCP allowlist.
- Migration 0035, schema v35.

## D-059 — Notebook redesign: neo-brutalist paper, no Paper dependency
**Status:** accepted (owner brief, 2026-12-08). Replaces the Paper style board
(D-046, D-050) as the visual source; supersedes the Paper gate in D-013.

- **Look.** Ivory paper and near-black ink, 2px outlines, square corners
  (2–3px), ruled rows. Yellow is the highlighter: the primary action,
  today, the current page, the selected tab, the next commitment. A pink
  binding edge marks the notebook index (sidebar and phone tabs). Mint
  marks what is shared or done. Geist stays.
- **Depth.** A hard offset block (`hard`, `raised`) only on primary
  actions and the few panels a screen leads with; everything else is flat.
- **Readable colour.** Yellow is never text on paper: `text-link` is a
  dark olive in light and the yellow in night; borders, rings and focus
  are ink.
- **Themes.** Light notebook and a matching night notebook. A device that
  never chose a theme now follows the system (it was Night); a saved
  choice is kept.
- **Design source.** DESIGN.md and the shipped components, not a Paper
  file. New screens reuse the components and tokens; no Paper approval is
  needed.
- **Home and Together (added the same day).** Home opens on a compact
  date header (no greeting) with an at-a-glance line, then today: the
  default order is Today, Reminders, Capture, … so the next commitment
  and what is due sit above the fold on a phone. The first widget leads
  the desktop bento (two columns by two rows, raised). Layout controls
  live behind **Edit layout**; saved layouts are kept as they are, and
  only the defaults changed. Home's Mine / Together switch links to the
  one Together page, which owns its saved layout (D-054) and leads with
  the next shared plan, proposals to answer and mutual free time, with
  jump links to chat, shared costs and Listen Together.
  `#/home?view=together` redirects to `#/together`; `#/together?thread=…`
  still opens at the chat.
- **Ruled pad and drag (added the same day).** In Light the page is a
  ruled notebook pad: faint blue rules every 32px and a red margin line
  from md up, with panels as fresh sheets on top; Night stays plain.
  Edit layout now supports dragging (this reverses D-023's buttons-only
  choice): drag a widget by its title bar onto another to take its place,
  with a mouse or touch (pointer events, the page scrolls near the
  edges). The move, size and hide buttons stay for the keyboard.

## D-060 — Brutal notebook: the owner's reference image is the visual source
**Status:** accepted (owner brief, 2026-12-08, branch `redesign/brutal-notebook`).
Supersedes D-059's look (square corners, ruled pad, sidebar index); keeps its
rules on readable colour, themes and the design source being DESIGN.md plus
the shipped components.

- **Reference.** `docs/sample/ref-img-1.webp` (gitignored): a neo-brutalist
  notebook page. Cream paper (#FFFDF0) with a warm lower band (#FFF3CF),
  near-black ink, cover yellow (#FFE500), a pink binding (#FF6FA3) and mint
  pills (#7EE0A8).
- **Shape and depth.** 2.5px ink outlines; rounded stickers (12px) and full
  pill buttons; a hard ink block shadow (4px, 6px raised) on everything that
  floats. In night the block is the cream edge colour, so depth still reads.
- **Type.** Archivo (OFL, self-hosted, variable) for headlines, numerals and
  tracked caps labels; Geist for body text. `font-mono` now maps to Geist
  with tabular figures, so times and counts read as text; real code, tokens
  and keys use `font-code` (Geist Mono).
- **Navigation.** No sidebar. A header band with the logo tile and the
  reference's yellow icon tiles (Today, Together, Tasks, Calendar; Reminders,
  Notes and Budget from xl) plus an ink **Index** tile that opens every page.
  The current page is pressed flat and turns pink. Below lg, the same tiles
  sit in the bottom tab bar (Today, Tasks, Ask, Calendar, Index).
- **Home.** A spread: the date as the headline (weekday underlined), the
  at-a-glance line, the suggestion as the call to action, today's counts as
  big numerals linking to their pages; the yellow cover with the pink spine
  holds the first widget of the layout (Today by default). The rest of the
  layout sits on the warm band. Edit layout shows every widget with its
  controls; saved layouts are unchanged.

## D-061 — Tasks group by category only; one level of subcategories
**Status:** accepted (owner, 2026-12-09).

- **No projects in Tasks.** Having both projects and categories on a task
  read as two ways to do the same thing. Tasks drops the project filter, the
  project field and the row label; categories are the one grouping. The
  Projects module, the API and stored `project_id` values stay.
- **Subcategories.** `categories.parent_id` (migration 0036) points at one of
  the owner's top-level categories. One level only: a subcategory can't have
  children, and a category with children can't move under another. Names
  stay unique per owner across both levels. Deleting a parent moves its
  children to the top level (same batch), so no item loses a category.
- **Filters.** Filtering by a parent also matches items in its
  subcategories.

## D-062 — Categories module replaces Projects
**Status:** accepted (owner, 2026-12-10).

- The Projects screen is gone from navigation. In its place, `#/categories`
  tracks each category: done/total over its tasks and its subcategories'
  tasks (cancelled left out), open tasks, and open reminders, each opening in
  Tasks or Reminders. The Categories manager sits beside the list when
  nothing is selected. Shortcut `g k`.
- Data stays: the projects API, stored projects, backup/import, and planner
  use of `project_id` are unchanged. Links to a project now open Tasks,
  since there is no project view.

## D-063 — Private, Visible, Together (Directory Together v2)
**Status:** accepted (owner goal "Directory Together v2.0", 2026-12-10).
Refines D-052: sharing becomes three levels, and approval is kept for
mutual decisions only.

- **Levels.** Private: owner only (no share row). Visible: personal, the
  partner reads it (minus hidden fields) and may comment, never edits.
  Together: joint, both edit. Stored on the existing `shares` row
  (`level`, migration 0037), so every access check stays server-side in one
  table. Ownership (`owner_id`), visibility (`level`, `omit`), assignment
  (`assignee_id`: a user, `both`, or NULL for unassigned) and permissions
  (`comments`, `completion`) are separate fields.
- **Defaults.** Item > category > module (`preferences.privacy`) > system.
  System: events, tasks, habits, projects and budget goals are Visible;
  money, notes, journal, reminders, inbox, files and audio are Private.
  On any failure a new item stays Private (fail closed).
- **What needs the partner.** Private↔Visible is the owner's own choice
  and immediate. Becoming joint, leaving joint, deleting a joint item,
  handing a joint task to the partner, a joint event's time or recurrence,
  and money changes (amount, split, plan, budget, target) are proposals
  (`needs_approval`). Routine joint edits and check-offs apply at once.
  Proposals keep accept/decline/counter/withdraw, stale checks, idempotent
  apply and the audit trail; tokens (MCP, devices) can propose, never
  approve.
- **One-time move.** Items made before `system_meta.privacy_cutoff` with
  no share row move to Visible once per person (`POST
  /api/v1/privacy/migration`, called by the client; idempotent). The
  proposal history keeps an item private when it is ambiguous: access was
  revoked, a proposal is pending, it was shared before, or a share was
  declined. Each decision is logged (`privacy_run_items`) and shown as the
  summary. Rollback removes only rows the move added that nobody changed
  since. Bulk turns a kind Private or Visible; never joint.
- **Cost.** `load_many` lists a kind in one query when more than four items
  are shared, so Visible-by-default stays inside D1's per-request limit.
  The 2,000 cap counts joint rows only.
- **Calendar (M3).** One native calendar with All/Me/Partner/Together,
  day/week/month/agenda, and You/Partner side by side in the agenda. The
  partner's private time is anonymous busy blocks; only scheduled tasks
  block time. Find a Time takes buffers, a preferred window and
  outside-work-hours; it only suggests, and an empty calendar is never
  consent. Our Rhythm (migration 0039) is one recurring household pattern
  with a pause that expires by itself. No external calendars.
- **Dashboard (M4).** The Together dashboard keeps one layout per person
  (D-054) and adds Ours (joint items only) and Our rhythm.
- **Mutual decisions (M5).** The D-052 refactor is `needs_approval` above;
  the audit found nothing else to change.
- **Date Jar (M6).** One jar per household (migration 0040): ideas, soft
  invitations that only the invited partner answers and that never book
  time, and memories on Our Timeline; Our Weekend shows what is planned.
  No counts, streaks or scores.
- **Chat, music, assistants (M7).** The chat is compact by default. A
  mini-player follows you outside Music; joining Listen Together pauses
  your own music and leaving resumes it. MCP tools take `visibility` and
  the instructions explain the three levels; assistants never reach chat or
  comments and can't approve. Chat sends, proposals and jar adds share a
  per-person quota (200 per 10 minutes, fails open). Partner data is never
  stored on the device and API responses are `no-store`, so revocation is
  immediate on the next load.
- **Known limits.** Rhythm and jar dates use UTC "today"; the Ours widget
  misses repeating events whose first day is outside the window; the
  side-by-side column says "Partner", not the name.

## D-064 — Together v2.1: a workspace with sections, not one long page
**Status:** accepted (owner goal "Directory Together v2.1", 2026-12-12).
A UI and information-architecture overhaul of D-063; the data model,
permissions, proposals, MCP, offline, chat, budgets and music are unchanged.
Plan, audit and before/after: docs/TOGETHER_V21.md.

- **Sections.** Together is a sub-directory with routes
  `#/together/<section>`: Overview, Calendar, Chat, Activities, Finances,
  Datebook, Memories, Music, Settings. Old links redirect (`?thread=` to
  Chat, `?share=` to Settings). Each partner orders and hides sections
  (`preferences.together_nav`, same shape as a dashboard layout); hidden
  sections still open from links.
- **Section rail.** On wide screens Together has its own section list left
  of the content; on a phone a Together bottom bar (Overview, Calendar, Chat,
  Activities, More). This is a nav inside one module, not the app sidebar
  D-059 removed; the header tiles stay the app's navigation.
- **Calendar first.** Overview is a week of both schedules with mutual free
  time and one-tap propose, fitting 1366×768. Owner colours (you, partner,
  together) are chosen per device and always paired with a text label.
- **Chat everywhere.** Together › Chat lists the partner chat and every
  commented shared item, unread first; a corner dock opens the chat from
  any other screen on wide displays. Phones use the Together tab.
- **Art direction.** DESIGN.md wins over the v2.1 plan where they differ:
  no ruled-paper background (D-059), no caps eyebrow over headlines, every
  chart has a table, icons are drawn. Illustration (Date Jar, turntable,
  scrapbook tape) is CSS/SVG with the house tokens; all motion stops under
  reduced motion.
- **Known limits.** Datebook favourites are per device (localStorage). The
  chat dock is wide-screen only. No real-device testing in this goal;
  phone checks are at 390×844 in headless Chrome.
