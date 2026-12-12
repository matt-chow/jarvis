# Handover

Base commit: 6e63df2
From: claude → To: (either; no handoff in progress)
Updated: 2026-12-12

## Directory Together v2.1, M1–M7 done (2026-12-12; D-064)
- Status: M1 8758711, M2 4675878, M3 40de908, M4 c556960, M5a–g 218b5d1..efad8e1,
  M6 3370833, M7 6e63df2; all pushed. Browser e2e all passed (M6 build), web
  unit tests 260, smoke passed locally and against staging (anonymous).
  **On staging** 2026-12-12: version 6ac5995a-ee78-4cd5-8a93-0ecc7f7c6240,
  schema v40 (no new migrations).
- In progress: nothing.
- Next steps (owner):
  1. Signed-in staging smoke (`BASE_URL=… DIRECTORY_API_TOKEN=dir_… npm run smoke`).
  2. Real-iPhone pass on the Together sections (bottom bar, More sheet, chat,
     Date Jar draw, music room). Not done by the agent.
  3. Reviewer items left open: calendar Propose chip tap size and clipped
     first hour label, week title clamping, one time format, scrollbar-gutter,
     chat dock covering the left column on long pages.
- Known gaps: Datebook favourites are per device; chat dock wide-screen only.
- Working tree: clean.

## Directory Together v2.0, M1–M8 code complete (2026-12-11; D-063)
- Status: every milestone is committed and pushed: M3 (6943153, dce52b1,
  6eb847b), M4 73caf0b, M5 audit + M6 4ef2020, M7 6b29ba1 and c8c553c, M8
  docs (ARCHITECTURE routes, D-063 addendum) in the commit after. Smoke,
  core tests (269), core/worker clippy and web typecheck pass.
  **On staging** (2026-12-11): migrations 0037–0040, version 4d15e05c,
  bookmark 0000005d-00000000-0000513f-d3b23266a46b86ebcb70fdd596e26c50.
- In progress: nothing.
- Next steps (owner):
  1. Done: `npm run ci` is green (8d9a98b).
  2. Done: staging deploy. Still to do: the signed-in staging smoke
     (`BASE_URL=… DIRECTORY_API_TOKEN=dir_… npm run smoke`).
  3. Real-iPhone checks: the mini-player above the tab bar (safe area), Join
     Listen Together pausing and "Back to my music" resuming your music, the
     compact chat strip and Expand, the agenda side-by-side columns at phone
     width, Date Jar invite/answer between two phones, Our Rhythm on both
     calendars, light/dark on the Together widgets.
  4. People with a saved Together layout add Ours, Weekend, Date Jar, Our
     rhythm and Timeline by hand (Home › Dashboard).
- Known gaps: rhythm/jar use UTC "today"; Ours misses repeating events whose
  first day is outside the window; the side-by-side column says "Partner";
  the who-sees-it picker is only in Notes among the personal kinds; journal
  entries have no create hook; no browser e2e step for the new flows.
- Working tree: clean after the M8 commit.

### Earlier (M3 slice 1 entry, base 8c644f4)
- Status: M1 and M2 are committed and pushed (0e1e0f7, 5efe635, c23ce66,
  434e256, 532a49f). M3 slice 1 (couple calendar filter, anonymous busy
  blocks, sessions count as busy) is 8c644f4. Smoke passes at every slice.
  **Not deployed**: staging needs migrations 0037 and 0038 (schema v38),
  so take a D1 bookmark first.
- In progress: M3 (native calendar). Left: Find a Time buffers, preferred
  windows and work hours; Our Rhythm with an expiring override; an agenda
  view; side-by-side schedules; hideable fields.
- Next steps, in the goal's order: finish M3, then M4 couples dashboard,
  M5 mutual decisions (most of D-052 is already `needs_approval`), M6 Date
  Jar/rituals/timeline, M7 chat/music/MCP/security, M8 tests, docs, staging.
- Known gaps: the who-sees-it picker is only in Notes among the personal
  kinds (not Reminders, Journal, Inbox); journal entries have no create hook.
- Working tree: clean.

### Earlier (M1 entry, 2026-12-11)
- Status: M1 (Private/Visible/Together) is committed and pushed: backend
  be703e5 (migration 0037, schema v37), UI de0e227. Smoke passed; core and
  web lib tests pass. **Not deployed**: staging needs migration 0037 first,
  so take a D1 bookmark first.
- In progress: nothing uncommitted.
- Next steps, in the goal's order:
  1. M1 leftovers: a level picker in quick capture and context menus (the
     server already accepts `visibility` on create); category-level defaults
     (`categories.visibility`, not read yet).
  2. M2 collaboration: per-person completion (`task_completions` exists),
     Mine/Partner/Both/Unassigned in the Tasks UI (`PUT
     together/assign`), habit summary/progress/details views, the budget
     extensions, then notes, goals, reminders, journal, inbox and audio.
  3. M3–M8 as in the goal: the native calendar rebuild, the couples
     dashboard, mutual decisions (most of the D-052 refactor is in
     `needs_approval`), Date Jar/rituals/timeline, chat/music/MCP, then tests,
     docs and the staging deploy.
- Working tree: clean.

## Brutal notebook redesign (2026-12-08, branch `redesign/brutal-notebook`)
- Status: milestones 1–8 of the D-060 redesign are committed on the branch,
  and CI is green. The branch is not merged to `main`, pushed, or deployed.
- Next steps for the owner:
  1. Review the branch.
  2. Merge it to `main` and push.
  3. Deploy to staging, then smoke-check on an iPhone.
- Working tree:
  - The root `.impeccable/` folder (design tooling sidecar) is untracked on
    purpose.
  - Nothing else is uncommitted.

## Repository location (read first)
The active repo is **`C:\Users\mchow\dev\jarvis`**. It was copied out of
OneDrive on 2026-10-24: git fsck is clean, the index and tree matched, and
verify, smoke, and browser e2e all passed there. The OneDrive copy
(`C:\Users\mchow\OneDrive\Documents\jarvis\jarvis`) is **retired at
9b9d978**. Don't edit it, and don't delete it without the owner's approval.

## Status
Goal (owner, 2026-10-24): a $0/month MVP centred on JARVIS on iPhone.
Order of work:
1. Repo migration ✅
2. Continuity ✅
3. Cloudflare staging: config ✅ (005250e). The deploy needs the owner
   (docs/STAGING.md).
4. JARVIS Alpha:
   - Shortcuts endpoint + JARVIS-only tokens ✅ (60dafec, D-042).
   - Task commands ✅ (29adfc2).
   - Optional OpenRouter free model ✅ (22714ab, D-043). Off until the
     owner sets a key; the live call is unverified.
   - Voice automations use the phone's date (64197f2).
   - Settings shows the Shortcut URL (a44d687).
5. Deterministic planner ✅ (29adfc2, D-041), with a project constraint
   (08c9b12).
6. Mail: feasibility research ✅ (docs/MAIL_FEASIBILITY.md). The OAuth
   test is **blocked on the owner** (Google/Microsoft clients and consent,
   plus a staging host for the redirect URI). No mail code until access is
   confirmed (owner rule: "verify access first").

Gate at 08c9b12: verify ✅ (core 133, web 96, handoff 50), smoke ✅, browser
e2e 32/32 ✅.

## In progress
See "Next steps"; this file is updated at each milestone.

## Next steps
0. **Staging prep is done** (2026-10-24). docs/STAGING.md is the
   step-by-step guide. Its first owner action is §1: `npx wrangler login`,
   run from `C:\Users\mchow\dev\jarvis`. Agents stop before
   creating any Cloudflare resource, activating billing, migrating, or
   deploying.
1. Owner: deploy staging (docs/STAGING.md), then build the iPhone Shortcut
   (docs/JARVIS_SHORTCUTS.md) and run the on-device checks. Misheard or
   unsupported phrases become parser tests.
2. Owner: optionally set `OPENROUTER_API_KEY` and a `:free`
   `JARVIS_AI_MODEL` on staging. Then check one unknown phrase end to end.
3. Owner: mail OAuth clients and consent test. Then implement the
   read-only inbox per the constraints in docs/MAIL_FEASIBILITY.md.
4. Owner-gated items: see PROGRESS.md › Unresolved decisions (staging
   deploy and on-iPhone check, OpenRouter key, mail OAuth clients, deleting
   the OneDrive copy).

## Working tree
Clean after each commit. No stashes.

## Notes
- A `wrangler dev --port 8799 --persist-to .wrangler/hdr` server (and its
  workerd), started from the OneDrive copy, has been running since
  2026-10-22 21:29. It's probably left over from the security-header review.
  Stop it if nobody needs it.
- Windows: prefix PATH with `~/.cargo/bin` for Rust.
- Scripted shell edits (sed, heredocs, `node -e`) drop backslashes in this
  environment. Edit text containing backslashes with an editor tool.
- Full gate: `npm run ci` (about 10 minutes), only when the owner asks
  (AGENTS.md › Ground rules). Run its pieces in the
  foreground if memory is tight.

## Done (earlier sessions)
- 2026-10-24, staging prep:
  - docs/STAGING.md rewritten in full.
  - Remote smoke covers tasks, private storage, and JARVIS ask; also
    `npm run smoke:remote-local`.
  - 75 e2e export files moved from Downloads to
    `C:\Users\mchow\Documents\Directory\Backups\e2e-test-exports\`
    (hash-verified).
  - e2e downloads now stay in the temp profile.
- Offline library (D-030), offline search (D-031), read-only offline Files
  (D-032), quota race and orphaned blobs (D-033, migration 0020), offline
  pinning (D-034), journal delete (D-035), triage (D-036), links (D-037),
  Unicode search (D-038), stale list loads (D-039). Gate: verify, smoke,
  and browser e2e 31/31.
- Watch item: the intermittent "Offline edits" failure. Its likely cause
  is fixed in D-039; not yet proven.

## Handoff log

## 2026-11-02: Reminders v1.0, M6 committed
M1 to M6 are committed (d88dedb, f982f21, 866d0db, 42fc7b9, and the M6
commit: Calendar and project reminders, JARVIS reminder and category
commands, device zone, Notes selection race fix). Gate for M6: verify ✅,
smoke ✅, browser e2e 40/40 ✅, eval:jarvis ✅ (PROGRESS.md log).
M7 (conflict recovery, D-049 slice 6) is committed too: verify, smoke, and browser e2e 40/40 pass.
Next steps:
1. M8: final verification, and the §15 report (live push pending manual
   verification).
2. Optional: agent.rs/ai.rs model actions for reminders (only the
   deterministic parser handles them now).
