# Design system

Directory's look: **a working notebook.** Ivory paper, near-black ink,
2px outlines, square corners and ruled rows. Yellow is the highlighter, a
pink binding edge marks the index, and mint marks what is shared or done.
Light and a matching Night; a device that never chose follows the system.
Decision: D-059 (replaces the D-046/D-050 look). This file and the shipped
components are the design source; there is no Paper gate.

## Tokens

Defined in `apps/web/src/index.css` and used through Tailwind names.

| Token | Light | Night | Use |
|---|---|---|---|
| `canvas` | #fffcef | #17160f | page |
| `panel` | #fffef9 | #211f17 | cards, sidebar, tab bar |
| `sunken` | #f5efd6 | #100f0a | inputs, wells, hover |
| `ink` | #111111 | #f6f0dc | text |
| `muted` | #57534a | #b5ad94 | secondary text (≥ 4.5:1) |
| `edge` | #111111 | #d9d0b2 | 2px outlines |
| `line` | ink 18% | ink 18% | rulings between rows |
| `accent` | #ffe14d | #ffd84a | highlighter fill: primary action, current page, selected tab, today, next |
| `accent-ink` | #111111 | #17160f | text on the highlighter |
| `link` | #6b5800 | #ffd84a | link and data text (yellow is never text on paper) |
| `pink` | #ff6fa8 | #ff7eb3 | binding edge, unread |
| `mint` | #8de4b8 | #7fdcae | shared, done, avatar |
| `ok` / `warn` / `bad` | #1d6b42 / #8a5600 / #b42d24 | #7fdcae / #ffc35a / #ff8a80 | status only |

`violet` and `periwinkle` are kept as chart-series names and point at pink
and mint.

- **Type:** Geist (UI) and Geist Mono (data: times, dates, amounts, counts,
  keys). Headings are extrabold with tight tracking; sentence case. The
  `label` utility (11px bold uppercase) is for group labels in the index
  only, not eyebrows above headings.
- **Radii:** 2–3px everywhere. Round shapes are kept for status dots,
  colour swatches, progress tracks and the record player.
- **Page:** in Light the `paper` utility rules the page like a notebook pad
  (blue rules every 32px, a red margin line from md up); Night is plain.
- **Depth:** flat by default. `raised` (4px hard offset) on the one panel a
  screen leads with; `hard` (2px) on primary actions. No blur, glass or
  gradients.
- **Utilities:** `card` (2px edge), `edge` (2px border), `hl` (highlighter
  behind text), `raised`, `hard`.
- **Density:** `html[data-density]` comfortable | compact sets
  `--pad-card`, `--gap-grid`, `--row` (Settings › This device).

## Motion

`--ease-out` cubic-bezier(0.23,1,0.32,1), `--ease-drawer`
cubic-bezier(0.32,0.72,0,1). Transform and opacity only, under 300 ms.
`.press` scales to 0.97 on press, and a pressed `hard` button drops its
shadow. Popovers, drawers and dialogs enter with `@starting-style`;
`prefers-reduced-motion` removes movement (the turntable stops spinning;
music keeps playing).

## Components

- `Panel`: outlined card with a ruled header; `raised` for the lead panel.
- `Button`: `primary` (highlighter fill, ink outline, hard shadow), default
  (outline), `ghost`, `danger`.
- `StatusChip`: dot, label and a mono value.
- `Empty`: dashed outline, bold title, one next action.
- `Icon` (`components/icons.tsx`): drawn 24px line icons. No emoji or text
  glyphs as icons.
- `LayoutEditor`: Edit layout controls shared by Home and Together: drag a
  widget by its title bar onto another (mouse or touch), or use the move,
  full width, hide, add and reset buttons.
- Shell: the sidebar is a notebook index (pink spine, ruled rows, current
  page highlighted); the phone tab bar has a pink strip, square tabs and a
  solid ink Ask button; the header is solid paper.

## Screens

- **Home:** a date header with the weekday highlighted and one at-a-glance
  line, then Today. The first widget leads the desktop bento (two columns
  by two rows, raised) with Suggested next beside it; on a phone the next
  commitment and what is due are above the fold. Widgets are the owner's
  saved layout behind Edit layout.
- **Together:** one page. Next together leads, then approvals and free
  time; chat, shared costs and Listen Together are one click away.
- Lists are ruled rows (`divide-y divide-line`), not cards.

## Rules

- Yellow marks one thing per region: what is current, next, or primary.
- Every chart has a table equivalent.
- Interface sounds are off by default and separate from music.
- No inert controls; no sample data presented as real.
