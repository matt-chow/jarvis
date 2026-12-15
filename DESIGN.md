---
name: Directory
description: A personal directory kept as a brutal notebook - cream paper, heavy ink, a yellow cover and a pink binding.
colors:
  canvas: "#fffdf0"
  band: "#fff3cf"
  panel: "#fffef8"
  sunken: "#f7f0d4"
  line: "rgb(17 17 17 / 16%)"
  ink: "#111111"
  edge: "#111111"
  muted: "#55524a"
  accent: "#ffe500"
  accent-ink: "#111111"
  link: "#7a6500"
  pink: "#ff6fa3"
  mint: "#7ee0a8"
  ok: "#1d6b42"
  warn: "#8a5600"
  bad: "#b42d24"
typography:
  display:
    fontFamily: "Archivo, Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "76px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.035em"
  headline:
    fontFamily: "Archivo, Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "52px"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.035em"
  title:
    fontFamily: "Archivo, Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "16px"
    fontWeight: 800
    letterSpacing: "-0.02em"
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    fontFeature: "tnum"
  label:
    fontFamily: "Archivo, Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 800
    letterSpacing: "0.1em"
  button:
    fontFamily: "Archivo, Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 700
  code:
    fontFamily: "Geist Mono, ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "13px"
    fontWeight: 400
rounded:
  xs: "4px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "14px"
  2xl: "16px"
  full: "9999px"
spacing:
  pad-card: "1.25rem"
  pad-card-compact: "0.875rem"
  gap-grid: "1.5rem"
  gap-grid-compact: "1rem"
  row: "2.75rem"
  row-compact: "2.25rem"
  page-gutter: "16px"
  page-gutter-md: "32px"
  page-max: "84rem"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "36px"
  button-default:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "36px"
  button-default-hover:
    backgroundColor: "{colors.sunken}"
  button-ghost:
    textColor: "{colors.muted}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "36px"
  button-danger:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.bad}"
    typography: "{typography.button}"
    rounded: "{rounded.full}"
    padding: "0 16px"
    height: "36px"
  card:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.lg}"
    padding: "{spacing.pad-card}"
  input:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "40px"
  status-chip:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "4px 10px"
  priority-medium:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.full}"
    padding: "0 6px"
  priority-high:
    backgroundColor: "{colors.pink}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    padding: "0 6px"
  nav-tile:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.md}"
    size: "40px"
  nav-tile-current:
    backgroundColor: "{colors.pink}"
    textColor: "{colors.ink}"
    rounded: "{rounded.md}"
    size: "40px"
  nav-tile-index:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.canvas}"
    rounded: "{rounded.md}"
    size: "40px"
  avatar:
    backgroundColor: "{colors.mint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.full}"
    size: "36px"
---

# Design System: Directory

Decision D-060 (replaces D-059's square ruled pad). Visual source: the owner's
reference image `docs/sample/ref-img-1.webp`. This file and the shipped
components are the design source; there is no Paper gate. Tokens live in
`apps/web/src/index.css` and are used through Tailwind names (`bg-panel`,
`text-muted`, `border-edge`, ...).

## Overview

**Creative North Star: "The Brutal Notebook"**

Directory is a notebook made loud: cream paper, near-black ink drawn heavy
(2.5px), rounded stickers that sit on hard ink blocks, a yellow cover bound in
pink, and mint pills. Everything that floats has a solid offset shadow; nothing
blurs. Headlines are heavy Archivo set tight, with one word underlined like a
pen stroke; small labels are tracked caps.

The page is a spread. A header band of yellow icon tiles replaces any sidebar;
Home sets the date as a headline on the left page and the yellow cover with
its pink spine and page fore-edge on the right, then drops the rest of the
layout onto a warm lower band. Light and a matching Night (the same notebook
on ink-black paper, turned down: mustard, dusty rose and sage, mid-tone
outlines and dim blocks for shadows); a device that never chose
follows the system.

**Key Characteristics:**
- Heavy ink outlines (2.5px) on every sticker, tile and control.
- Hard block shadows (4px, 6px raised), never blur.
- Rounded stickers (12px) and full pills; dots and the record stay round.
- Yellow cover, pink binding and current page, mint pills.
- Archivo display and caps labels over Geist body text.

## Colors

A warm paper palette with three loud flat inks (yellow, pink, mint) that only
ever appear inside an ink outline.

### Primary
- **Cover Yellow** (accent): primary action, today, the current item in a
  list, selection, the Home cover and every resting nav tile. Text on it is
  accent-ink.

### Secondary
- **Binding Pink** (pink): the cover's spine, the logo tile, the current page
  tile (pressed), high priority, work sessions on the planner, unread.

### Tertiary
- **Pill Mint** (mint): tags, shared, done, the avatar, the income series.

### Neutral
- **Cream Paper** (canvas): the page, header and tab bar.
- **Warm Band** (band): the lower band on Home, empty states and offline notes.
- **Sticker** (panel): cards, inputs, popovers.
- **Pressed Paper** (sunken): wells and hover.
- **Ink** (ink / edge): text, outlines, block shadows.
- **Pencil** (muted): secondary text (at least 4.5:1).
- **Olive** (link): links and the underlined headline word on paper.
- **Hairline** (line): rulings between rows inside a sticker.
- **Status** (ok / warn / bad): status text and dots only.

Night (`data-theme="night"` or the system, unless the device chose light) is
the same notebook turned down, so nothing glows on the dark paper: canvas
#17160f, band #1d1b15, panel #23211b, sunken #121109, ink #e8e2cf, muted
#aaa28c, outlines (edge) #8a836e, block shadows (block) #4a4539. The loud inks
soften but keep their roles: the cover goes mustard (accent #e5c35a,
accent-ink #17160f), link #e2c672, dusty rose pink #e098b5, sage mint #8cc7a3,
ok #8cc7a3, warn #e2b56c, bad #ec948a.

### Named Rules
**The Fixed Ink Rule.** Text on pink or mint is always #111111, in both
themes; those fills stay light at night (dusty rose and sage, still at least
4.5:1 with #111111), so they never take the theme's ink.

**The No Yellow Text Rule.** Yellow is a fill, never text on paper. Links and
the marked word use olive (link).

**The One Highlight Rule.** Yellow marks one thing per region: the current,
next or primary item. Resting nav tiles are the shell's exception.

## Typography

**Display Font:** Archivo (variable, self-hosted, OFL) with Geist fallback
**Body Font:** Geist with system sans fallback; tabular figures on by default
**Code Font:** Geist Mono, through `font-code` only

**Character:** a heavy grotesk shouting headlines and caps labels over a calm,
neutral body face. `font-mono` maps to Geist with tabular figures, so times,
dates, amounts and counts read as text; real code, tokens and keys use
`font-code`.

### Hierarchy
- **Display** (Archivo 800, 44/64/76px by breakpoint, line-height 1, -0.035em):
  the Home date headline; the weekday carries the olive underline mark. Also
  the Home count numerals (34/48px).
- **Headline** (Archivo 800, 34/52px, line-height 1): the page title, ending
  in a full stop ("Tasks."), with the page summary in muted body text under
  it from md.
- **Title** (Archivo 800, 16px, -0.02em): empty-state and sticker titles that
  are a sentence rather than a label.
- **Body** (Geist 400, 15px): everything you read.
- **Label** (Archivo 800, 11px, 0.1em, uppercase): sticker titles, field
  names, column heads, Index groups, the caption under each count. Nav tile
  captions are the same face at 10px.
- **Button** (Archivo 700, 13px, sentence case).

### Named Rules
**The Underlined Word Rule.** A headline may underline one word: olive text
over a thick ink underline (0.08em, offset 0.12em). Only the Home weekday uses
it today.

**The Label Is A Title Rule.** Caps labels name the thing they sit on (a
sticker, a field, a column). They are not eyebrows stacked above a headline.

## Layout

- **Page:** max width 84rem, 16px gutters (32px from md). The header band
  carries the wordmark at left and the page tiles at right over a full-width
  2px ink rule.
- **Spread (Home):** two columns from lg (`1fr / 1.05fr`, 48px apart). Left:
  date headline, at-a-glance line, the suggestion card, a 2px ink rule, four
  counts and Edit layout. Right: the yellow cover holding the first two
  widgets of the saved layout. The remaining widgets sit on the warm band
  below a 2px ink rule, in a 2-column (md) / 3-column (xl) dense grid. On a
  phone the order is date, cover, suggestion, counts.
- **Lists** are ruled rows (`divide-y divide-line`) inside a sticker, not
  cards per row.
- **Density** (Settings, per device): `html[data-density]` comfortable |
  compact sets card padding, grid gap and row height.
- **Bottom clearance:** pages pad 10rem at the bottom below lg so the fixed
  tab bar never covers content.

## Elevation & Depth

Depth is a solid block of the edge colour offset down and right. There is no
blur, glass or gradient anywhere; Tailwind's shadow-sm/md/lg are remapped to
the blocks, so legacy shadow classes still come out hard.

### Shadow Vocabulary
- **Sticker** (`4px 4px 0 0 edge`): every card, primary button, popover menu,
  stickers on the cover.
- **Raised** (`6px 6px 0 0 edge`): the cover, the Index popover, a dragged
  widget, the one panel a screen leads with.
- **Tile** (`3px 3px 0 0 edge`): nav tiles, the logo tile, focused inputs.

### Named Rules
**The Press Rule.** Pressing drops a control onto its shadow: a hard button
lifts 1px on hover (5px shadow) and travels 4px onto the paper on press with
the shadow gone. The current nav tile stays pressed (3px in, no shadow).

**The Night Block Rule.** Shadows use the `block` token (`--hard`, `--hard-sm`,
`var(--block)`), never `edge`. In Light both are ink; in Night the block
(#4a4539) sits a step darker than the outline (#8a836e), so depth still reads
on dark paper without a bright slab beside every card.

## Shapes

Rounded, not soft. Stickers take 12px, the cover 16px, tiles and inputs 10px,
small swatches 4px. Buttons, chips, filters, view switches, priority tags and
the avatar are full pills. Dots, colour swatches, progress tracks and the
record player are circles. Every one of them carries the 2.5px ink outline
(2px on inputs, chips and planner items; 1.5px on priority tags).

Empty states and offline notes are dashed outlines (ink at 50%) on the band.
Flexible planner time is dashed; reminders are dotted in warn.

## Components

### Buttons
Tactile pills you push into the page.
- **Shape:** full pill, 36px min height, 2.5px ink outline.
- **Primary:** cover yellow with the sticker block shadow. Disabled is an
  empty hairline outline in muted text, never a faded yellow.
- **Default:** sticker fill, ink text, pressed-paper hover.
- **Ghost:** no visible outline, muted text, pressed-paper hover.
- **Danger:** sticker fill with bad text.
- **Press:** buttons translate 1px on press, never scale (4px for hard ones,
  see The Press Rule). Labels render in sentence case.

### Chips and tags
- **StatusChip:** pill, 2px outline, a ringed tone dot, a label and a bold
  tone value.
- **PriorityTag:** labelled pill (Low on paper, Med on yellow, High on pink)
  replacing the old !, !!, !!! marks.
- **Mint pills** for tags and shared items.

### Cards / Containers
- **Panel:** a sticker (12px, 2.5px outline, sticker block) with a caps label
  title; text after " · " in the title becomes a muted count beside it.
  `raised` for the screen's lead panel.
- **Empty:** dashed outline on the band, a bold title, one next action.

### Inputs / Fields
- **Style:** 40px min height, 10px radius, 2px ink outline, sticker fill,
  15px text, muted placeholder.
- **Focus:** no outline ring; a 3px tile block appears under the field.
- **Native controls:** checkboxes and radios at 18px and ranges take the ink
  as their accent colour. Keyboard focus elsewhere is a 3px ink outline,
  offset 3px.

### Navigation
- **Header tiles (lg up):** Today, Together, Tasks, Calendar (Reminders,
  Notes, Budget from xl), each a 40px yellow tile with a drawn icon on its
  tile block and a 10px caps caption. The current page is pressed flat and
  turns pink.
- **Index tile:** an ink tile that opens every page, grouped, on a raised
  sticker popover, with Settings and Shortcuts pills. It shows pressed when
  the current page has no tile of its own.
- **Tab bar (below lg):** the same tiles at 36px along the bottom on cream
  over a 2px ink rule: Today, Tasks, Ask (ink tile), Calendar, Index.
- **Wordmark:** the pink logo tile on its tile block beside DIRECTORY in
  Archivo black caps. Used on the header, sign-in, join, authorize and
  loading screens.
- **Avatar:** mint pill with the initial, on a hard block; it opens Settings.

### The Cover (signature)
Home's yellow book: 16px radius, 2.5px outline, raised block, a pink binding
down the left edge (20px, 32px from md) and two stacked page edges down the
right (the fore-edge). Its stickers land once on load (a 420ms drop onto
their shadow).

### Planner items
Commitments are solid yellow stickers; flexible events dashed on paper; fixed
work sessions pink; flexible work sessions dashed pink; deadlines outlined on
paper; reminders dotted in warn. All on a 2px ink edge.

### Icons
`Icon` (`components/icons.tsx`) draws 24px line icons (stroke 1.6, 2 on
tiles). Chevrons and the gear are drawn.

### LayoutEditor
Shared by Home and Together: drag a widget by its title bar onto another
(mouse or touch) or use the move, full width, hide, add and reset buttons. The
lifted widget takes the raised block; its target shows a 3px dashed ink
outline over a 35% yellow wash.

### Motion
`--ease-out` cubic-bezier(0.23,1,0.32,1), `--ease-drawer`
cubic-bezier(0.32,0.72,0,1). Transform and opacity only, under 300ms except
the cover landing. Popovers and dialogs drop in from up-left
(`@starting-style`), drawers slide from the right, a completed check settles
once. Reduced motion removes all movement (the turntable stops spinning; the
music keeps playing).

## Do's and Don'ts

### Do:
- **Do** outline every sticker, tile and control in ink at 2.5px (2px on
  inputs, chips and planner items).
- **Do** use a hard block shadow (4px, 6px raised, 3px on tiles) for anything
  that floats.
- **Do** make buttons, filters, chips and view switches full pills.
- **Do** set headlines, numerals and labels in Archivo, body in Geist, and
  real code in Geist Mono via `font-code`.
- **Do** write #111111 text on pink and mint in both themes.
- **Do** give every chart a table equivalent.
- **Do** keep interface sounds off by default and separate from music.

### Don't:
- **Don't** use blur, glass, gradients or soft shadows.
- **Don't** put yellow text on paper; use olive (link).
- **Don't** use emoji or text glyphs as icons; draw them with `Icon`.
- **Don't** bring back the sidebar, square corners or the ruled pad (D-059).
- **Don't** stack a caps label above a headline as an eyebrow.
- **Don't** ship inert controls or present sample data as real.
