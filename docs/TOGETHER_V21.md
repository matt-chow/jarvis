# Together v2.1: UX and information architecture (D-064)

v2.0 (D-063) works but is one 1,100-line page: every feature stacked in a
two-column bento of identical bordered cards. v2.1 is a UI and IA overhaul.
Backend changes only where a front-end need is proven (listed below).

## 1. Audit (2026-12-12, before)

Captured with `SCREENSHOT_DIR=… node scripts/together-tour.mjs` (two partners,
seeded through the API: visible/private/joint events, joint tasks and a habit,
a pending proposal, rhythm, jar ideas with an invitation, memories, three
split expenses, chat). Measured overflow of `<main>` on `#/together`:

| Size | Overflow (px) |
|---|---|
| 1366×768 | 3,236 |
| 1440×900 | 3,104 |
| 390×844 | 5,275 |

Findings:
- **Everything on one page.** Approvals, Ours, Weekend, Jar, Find a time,
  Rhythm, Partner today, Shared list, Share form, Costs, Timeline, Chat and
  Listen Together render in sequence. A "Jump to" row is the only navigation.
- **No calendar in Together.** "Our weekend" and "Partner today" are text
  lists; the real time grid exists only in the main Calendar.
- **Main Calendar** already has the shared engine (TimeGrid, MonthView,
  AgendaView; All/Me/Partner/Together; anonymous busy blocks; rhythm
  markers) but: ownership is not coloured (partner events are plain panels),
  no mutual free-time shading, no one-tap proposal from free time, and the
  grid opens at midnight so a 1366×768 week shows 00:00–06:00.
- **Generic cards.** Every section is the same `Panel`; no hierarchy, no
  visuals (no progress, no charts, no illustration), lots of form chrome
  (Rhythm and Find a time show all inputs all the time).
- **Duplication.** Joint tasks appear in Ours and in Shared; plans appear in
  Next together, Ours, Weekend.
- **Deep links.** Only `?thread=` and `?share=`; no per-section URLs, so
  Back can't return to a section.

## 2. Information architecture

Global Directory navigation stays. Together becomes a sub-directory with its
own routes (`#/together/<section>`):

| Section | Holds (moved from v2.0) |
|---|---|
| Overview | week mini-calendar, partner now/next, next joint plan, mutual free time, decisions (accept/decline inline), task progress, balance, jar teaser |
| Calendar | the shared Calendar engine, couple mode, Find a time, Our rhythm |
| Activities | Tasks / Habits / Goals / Projects tabs, Mine / Partner / Ours |
| Finances | balance + settle, spending chart from shared splits, shared categories and goals, ledger |
| Datebook | the Date Jar (draw animation), invitations, weekend, rhythm |
| Memories | the timeline as a scrapbook; plans that happened |
| Chat | the full conversation; comments threads (`?thread=`) |
| Music | Listen Together |
| Settings | navigation order/hide/reset, overview layout, colours, home zone, share something, everything shared |

Navigation: desktop (≥lg) a compact secondary sidebar left of the content;
phone a Together bottom bar (Overview, Calendar, Chat, Datebook, More) that
replaces the global tab bar inside Together, with "Directory" in More to go
back. Unread counts on Chat, pending decisions on Overview.

Old links: `#/together` → Overview; `#/together?thread=…` → Chat;
`#/together?share=…` → Settings (share form preselected);
`#/home?view=together` → Overview (unchanged).

## 3. Overview wireframe (1366×768, one viewport)

```
┌ sidebar ┐┌───────────── Overview ─────────────────────────────────────┐
│Overview ││ Sam ● free now · next Dentist 8:30  │ Alex ● busy until 9:30│
│Calendar ││──────────────────────────────────────────────────────────────│
│Activit. ││  MON  TUE  WED  THU  FRI  SAT  SUN   │ NEXT TOGETHER          │
│Finances ││ ▓▓  ░░  ▓▓  ▓▓       ▒▒  ▓▓          │ Dinner at Lupa  Wed 19:30│
│Datebook ││ ▓▓      ██  ▓▓  ░░   ▒▒              │ ───────────────────── │
│Memories ││    ▓▓   ██           ▒▒   (week,     │ DECISIONS · 1         │
│Chat  2  ││ shaded = both free;  time-positioned)│ Movie night [✓][✗]    │
│Music    ││ selected day ▸ its events below      │ ───────────────────── │
│Settings ││──────────────────────────────────────│ TOGETHER TASKS 1/3 ▰▱▱ │
└─────────┘│ Wed 16: 19:30 Dinner at Lupa · …     │ BALANCE Alex owes 64.80│
           └──────────────────────────────────────┴───────────────────────┘
```

Phone: partner strip, a 7-day strip (dots per owner) with the selected day's
agenda under it, then Next together and Decisions. Bottom bar.

## 4. Visual system (reuses DESIGN.md tokens)

- Ownership colours (consistent everywhere, chosen in Settings, stored per
  device): Me = cover yellow (`accent`), Partner = binding pink (`pink`),
  Together = mint (`mint`); private partner time = hatched sunken block,
  labelled "Busy". Each block also carries a text label, never colour alone.
- Mutual free time: a faint mint wash in the grid, tap to propose.
- Sections get distinct compositions: Overview a split grid, Finances a
  ledger with ruled lines and a bar chart, Datebook an illustrated jar,
  Memories a scrapbook of tilted paper slips, Chat a full-height thread.
- Paper texture: a subtle ruled-line background on section surfaces, no
  new fonts, no new colours.
- Motion: jar shake/draw/unfold, block hover; all behind
  `prefers-reduced-motion`.

## 5. Backend changes (proven blockers only)

- Preferences: `together_nav` (per-partner section order/hidden), same shape
  as a dashboard layout. Needed because navigation customisation is per
  partner and must follow them across devices.
- Preferences: a `week` Overview widget id.

## 6. Milestones

1. Audit, tour script, this plan.
2. Workspace: sub-routes, sidebar/bottom nav, More, nav prefs, old links.
3. Overview: week mini-calendar, compact widgets, one-viewport fit.
4. Calendar: ownership colours, free-time shading + one-tap propose,
   Together Calendar section.
5. Subpages: Activities, Finances, Datebook, Memories, Chat, Music, Settings.
6. Art direction pass.
7. QA: rendered review in both themes, tests, docs, staging.

## 7. After (2026-12-12, M7)

Same tour and seed, after M2–M6. Vertical overflow of `<main>` in px
(0 = fits one viewport). Horizontal overflow is 0 on every route and size.

| Route | 1366×768 | 1440×900 | 390×844 |
|---|---|---|---|
| Overview (`#/together`) | 0 (was 3,236) | 0 (was 3,104) | 413 (was 5,275) |
| Calendar | 626 | 533 | 1,376 |
| Chat | 0 | 0 | 63 |
| Activities | 0 | 0 | 117 |
| Finances | 222 | 90 | 552 |
| Datebook | 66 | 0 | 861 |
| Memories | 0 | 0 | 313 |
| Music | 0 | 0 | 0 |
| Settings | 1,301 | 1,169 | 2,720 |

Settings is long by design: it holds the full shared list and the share
form. Calendar scrolls inside its time grid.

Deviations from this plan: no ruled-line background (DESIGN.md forbids the
ruled pad, D-059); the phone bar is Overview, Calendar, Chat, Activities,
More (Datebook moved into More). See D-064.
