---
name: Valuation Toolkit
description: A live banker's pitch book. Claret shell, cool-paper exhibits, and every figure marked by where it came from.
colors:
  shell: "oklch(0.285 0.082 14)"
  shell-raised: "oklch(0.345 0.092 14)"
  shell-rule: "oklch(0.4 0.08 14)"
  shell-ink: "oklch(0.965 0.012 30)"
  shell-ink-2: "oklch(0.82 0.035 20)"
  paper: "oklch(0.988 0.003 250)"
  panel: "oklch(0.966 0.006 250)"
  panel-strong: "oklch(0.935 0.009 250)"
  rule: "oklch(0.885 0.008 250)"
  rule-strong: "oklch(0.7 0.012 255)"
  ink: "oklch(0.225 0.018 262)"
  ink-2: "oklch(0.4 0.018 262)"
  ink-3: "oklch(0.5 0.016 262)"
  input: "oklch(0.44 0.2 264)"
  input-tint: "oklch(0.955 0.025 264)"
  sourced: "oklch(0.4 0.105 158)"
  claret: "oklch(0.44 0.14 14)"
  claret-tint: "oklch(0.955 0.02 14)"
  warning: "oklch(0.47 0.11 65)"
  warning-tint: "oklch(0.955 0.04 85)"
  error: "oklch(0.47 0.18 28)"
  error-tint: "oklch(0.955 0.03 28)"
  moved: "oklch(0.72 0.16 75)"
  chart-range: "oklch(0.44 0.14 14)"
  chart-context: "oklch(0.6 0.014 255)"
  shell-dark: "oklch(0.255 0.078 14)"
  shell-raised-dark: "oklch(0.315 0.09 14)"
  shell-rule-dark: "oklch(0.37 0.08 14)"
  shell-ink-dark: "oklch(0.95 0.012 30)"
  shell-ink-2-dark: "oklch(0.79 0.04 20)"
  paper-dark: "oklch(0.172 0.02 14)"
  panel-dark: "oklch(0.205 0.024 14)"
  panel-strong-dark: "oklch(0.25 0.03 14)"
  rule-dark: "oklch(0.3 0.03 14)"
  rule-strong-dark: "oklch(0.46 0.035 14)"
  ink-dark: "oklch(0.935 0.008 30)"
  ink-2-dark: "oklch(0.79 0.014 24)"
  ink-3-dark: "oklch(0.68 0.018 20)"
  input-dark: "oklch(0.77 0.125 258)"
  input-tint-dark: "oklch(0.29 0.05 262)"
  sourced-dark: "oklch(0.79 0.115 158)"
  claret-dark: "oklch(0.74 0.115 14)"
  claret-tint-dark: "oklch(0.29 0.05 14)"
  warning-dark: "oklch(0.82 0.11 80)"
  warning-tint-dark: "oklch(0.3 0.045 80)"
  error-dark: "oklch(0.76 0.14 28)"
  error-tint-dark: "oklch(0.3 0.06 28)"
  moved-dark: "oklch(0.8 0.15 80)"
  chart-range-dark: "oklch(0.68 0.13 14)"
  chart-context-dark: "oklch(0.5 0.02 250)"
typography:
  title:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.25
  head:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.375
  lead:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.45
  body:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  table-figure:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.78125rem"
    fontWeight: 400
    lineHeight: 1.3
    fontFeature: "tnum, lnum"
    fontVariation: "wdth 82"
  note:
    fontFamily: "Archivo, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  control: "2px"
  mark: "50%"
spacing:
  row: "26px"
  cell-x: "10px"
  rail-inset: "12px"
  gutter: "24px"
  column-gap: "32px"
  exhibit-foot: "32px"
components:
  sheet-header:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    typography: "{typography.table-figure}"
    height: "26px"
    padding: "0 10px"
  sheet-section-band:
    backgroundColor: "{colors.panel-strong}"
    textColor: "{colors.ink-2}"
    typography: "{typography.note}"
    height: "24px"
  sheet-projected-column:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
  figure-reported:
    textColor: "{colors.sourced}"
    typography: "{typography.table-figure}"
  figure-input:
    textColor: "{colors.input}"
    typography: "{typography.table-figure}"
  figure-selected:
    backgroundColor: "{colors.claret-tint}"
    textColor: "{colors.ink}"
  figure-base-case:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
  figure-base-case-selected:
    backgroundColor: "{colors.claret}"
    textColor: "{colors.paper}"
  cell-editing:
    backgroundColor: "{colors.input-tint}"
    textColor: "{colors.input}"
    height: "26px"
  cell-invalid:
    backgroundColor: "{colors.error-tint}"
    textColor: "{colors.error}"
  rail-item:
    textColor: "{colors.shell-ink-2}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 10px"
  rail-item-current:
    backgroundColor: "{colors.shell-ink}"
    textColor: "{colors.shell}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 10px"
  search-field:
    backgroundColor: "{colors.shell-raised}"
    textColor: "{colors.shell-ink}"
    rounded: "{rounded.control}"
    height: "36px"
  case-option-current:
    backgroundColor: "{colors.shell-ink}"
    textColor: "{colors.shell}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 10px"
  segmented-option-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    height: "26px"
    padding: "0 10px"
  text-button:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 10px"
  notice-info:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  notice-warning:
    backgroundColor: "{colors.warning-tint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  notice-error:
    backgroundColor: "{colors.error-tint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  sources-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    width: "300px"
  exhibit-title-lead:
    textColor: "{colors.ink}"
    typography: "{typography.title}"
  exhibit-title:
    textColor: "{colors.ink}"
    typography: "{typography.head}"
---

# Design System: Valuation Toolkit

## Overview

**Creative North Star: "The Live Pitch Book"**

Every screen is a page from a banker's pitch book that happens to be live: an exhibit with a takeaway for a title, the evidence beneath it, and its sources at its foot. The shell is a deep claret (the rail and the company bar); the work area is a cool paper-white with a second, slightly cooler neutral for panels. There are no cards, no metric tiles and no resting shadows. Hairline rules and tinted bands do the dividing, and the square 2px corner is the only corner.

The system exists to make a number defensible. Where a figure came from is told by form as well as colour: read from a filing is green and upright, derived is italic, estimated is italic with a ring after it, computed by a model is plain ink, the analyst's own input is blue with a dotted underline, and a model's override is blue with a solid one. A selected figure draws a one-pixel claret leader to its entry in the sources panel. Density is high and the scale is fixed: this is a tool read at one distance, at a desk, beside a spreadsheet.

The dark theme is designed on its own: the shell stays claret and the work area drops to a wine-black of the same hue (hue 14) beside it. It is not an inversion of the light theme.

**Key Characteristics:**
- One grotesque family (Archivo) with a width axis: normal width for text, a narrower cut (82%) for every figure.
- One figure size per table; rank is carried by weight, rule, band and reversal, never by size.
- Claret is the house colour: shell, selection, the current case, the leader line, reference marks.
- Blue, green and ink are the modelling colour code and are never used for decoration.
- Flat at rest. Shadow appears only on surfaces that float over the page.
- Amounts are always $ millions; negatives are in parentheses; a missing figure is an em dash, never zero.

## Colors

A restrained palette in two halves: a claret shell that frames the work, and a cool neutral ground on which three functional hues (blue, green, ink) tell the reader where each figure came from. Values are OKLCH and are normative in the frontmatter; each theme assigns every role and components use roles only. Dark values carry a `-dark` suffix.

### Primary
- **House Claret** (`claret`, hue 14): selection, the current case on the bar, the leader line, reference marks after row labels, links to filings, the valuation bars in charts. Rendered lighter in dark (`claret-dark`) so it still reads as ink-on-wine.
- **Claret Tint** (`claret-tint`): the wash behind a selected figure and the active option in the company search list.

### Secondary (the shell)
- **Deep Claret Shell** (`shell`): the rail and the company bar. A paired set carries the chrome: `shell-raised` for fields and hover, `shell-rule` for hairlines, `shell-ink` for text and the reversed current item, `shell-ink-2` for secondary text.

### Tertiary (the modelling code)
- **Analyst Blue** (`input`): the analyst's own assumptions, caret colour, the default focus ring. A dotted underline marks an editable input; a solid one marks a value overridden for one model only. `input-tint` is the field behind a cell being edited.
- **Filing Green** (`sourced`): a figure read directly from an SEC filing. Upright, no underline.

### Neutral
- **Cool Paper** (`paper`): the work area and the sticky table header ground.
- **Cooler Panel** (`panel`): the sources panel, projected-year columns, the info notice. `panel-strong` is the section band and hover ground.
- **Ink** (`ink`, `ink-2`, `ink-3`): text, computed figures and the heavy rule under table headers (`ink`); secondary labels (`ink-2`); quiet text, notes, not-available dashes (`ink-3`).
- **Rule** (`rule`, `rule-strong`): the hairline under every table row; the stronger line under section bands and around controls.

### State
- **Warning** (`warning`, `warning-tint`), **Error** (`error`, `error-tint`): notices and an entry that failed validation. Always paired with an icon and words.
- **Moved Amber** (`moved`): the 4px change mark ahead of a figure the last edit moved.
- **Chart** (`chart-range`, `chart-context`): claret for valuation ranges, a neutral for market context. In dark the context bar is a cool grey (hue 250) because a warm one sits too close to the claret bars for red-weak vision.

### Named Rules
**The Source Form Rule.** A figure's origin is told by form and colour together: green upright (reported), ink italic (derived), ink italic with a ring (estimated), ink upright (model), blue dotted (input), blue solid (override), dash (missing). Colour is never the only carrier. A new kind of figure gets its own form, not a new hue.

**The House Colour Rule.** Claret means "this is what you are looking at": the selection, the current case, the leader, the reference mark. It does not decorate. Blue is only for what the analyst may change; green is only for what a filing states.

**The Same Hue Dark Rule.** The dark theme keeps the shell claret and moves the work area to hue 14 at low lightness. It is designed per role, not derived by inverting the light values.

## Typography

**Display / Body / Figure Font:** Archivo (self-hosted variable, weight 100 to 900, width 62% to 125%, with ui-sans-serif and system-ui as fallbacks). Upright in Latin and Latin-ext; italic in Latin only, because italic is used for figures alone.

**Character:** One grotesque carries the whole interface. Width does the work a second family would: normal width for text, a narrower cut for numerals so wide tables fit, with tabular lining digits so columns align.

### Hierarchy
- **Title** (600, 22px, tight leading): the lead exhibit of each view and the selected figure in the sources panel. On a phone the lead title steps down to Head.
- **Head** (600, 18px, snug): every other exhibit title, a full-sentence takeaway computed from its own data, balanced, at most 78ch wide.
- **Company name** (600, 20px, tight): the company bar's h1. This size sits between Head and Title and is set in place rather than from the scale.
- **Lead** (600 in the shell wordmark and prices, 15px): the product name, the share price, the start-page intro.
- **Body** (400, 13px, 1.45): interface text, descriptions, controls. Descriptions sit in `ink-2`.
- **Table figure** (400, 12.5px, 1.3): all figures in a table, at one size per table. Width 82%, tabular lining digits. Row labels return to normal width.
- **Note** (400, 11px): source lines, exhibit notes, shell data lines, the legend, axis ticks, chart basis lines. The table section band uses this size at 600 weight, uppercase, with 0.02em tracking.

### Named Rules
**The One Size Per Table Rule.** Inside a table every figure is 12.5px. Rank is carried by weight (600 on totals and the base case), the rule above a total, a tinted band, and reversal, not by size.

**The Narrow Figures Rule.** Figures take the 82% width cut with tabular lining digits; text inside a table of figures goes back to 100%. A figure outside a table (price, selected-figure display, chart values) uses the same `figures` treatment.

**The Takeaway Title Rule.** An exhibit title is a sentence stating what the exhibit shows, computed from the exhibit's own data. It is never a label such as "Overview".

## Layout

A three-column shell: a 232px rail (14.5rem), a flexible work area, and a 300px sources panel (18.75rem). The page scrolls as a document; the rail, the company bar (min 64px) and the sources panel are sticky. The work area has 24px side padding, 20px top, and exhibits separated by a 32px foot. Where two exhibits sit side by side the column gap is 32px.

Responsive behaviour is by max-width. Below 1320px side-by-side exhibits stack. Below 1180px the sources panel leaves its column and becomes a bottom sheet (max 46dvh) that rises only when a figure is selected. Below 760px the shell collapses to one column: the rail becomes a bar (search, then the view list scrolling sideways), the company bar folds to two rows, the rail's foot (data lines, theme, disclaimer) moves to the page foot, tables give their label column 7.5rem to 42vw and wrap, and the chart's label column narrows to 7.5rem.

Table rhythm: rows are 26px (section bands 24px), cell padding 10px, row labels pinned left at a 13.5rem minimum on desktop, `nowrap` figures, one hairline under every row. Tables scroll sideways inside their own wrapper; their header sticks to that wrapper, not to the page.

Density is deliberate and uniform. There are no card gutters, no hero spacing, and no whitespace used as decoration.

## Elevation & Depth

Flat at rest. Depth is carried by tonal layering and rules: the shell is darker than the work area, the sources panel is a cooler tone with a hairline at its left edge, and each exhibit opens with a 1px ink rule. Shadow appears only on surfaces that float over the page.

### Shadow Vocabulary
- **Dropdown** (`box-shadow: 0 8px 24px -8px oklch(0.2 0.05 14 / 0.35)`): the company search list.
- **Tooltip** (`box-shadow: 0 6px 18px -6px oklch(0.2 0.05 14 / 0.35)`): the chart bar's hover tooltip.
- **Rising sheet** (`box-shadow: 0 -12px 32px -12px oklch(0.2 0.05 14 / 0.4)`): the sources sheet below 1180px.
- **Selection edge** (`box-shadow: inset 0 0 0 1px claret`): a selected cell. It is an outline, not a shadow.

### Named Rules
**The Flat At Rest Rule.** No resting surface has a shadow. A shadow means "this sits over the page right now", and a soft diffuse one at that.

## Shapes

Square. One corner radius, 2px (`rounded.control`), on every control, field, notice, tooltip and list. Inner options of a segmented control use 1px so they sit inside the 2px frame. The only round forms are the 5px ring that marks an estimated figure and the dots of marks. Borders are 1px hairlines; there are no cards, no pills and no clipped silhouettes. The football-field bar is a 14px-high rounded-control strip on a hairline grid, with an ink tick and a paper ring for the marked point.

## Components

### Exhibit
The unit of the book. A 1px ink rule on top, a takeaway title (Title for the lead, Head otherwise), an optional `ink-2` description, optional actions to the right, the evidence, and a foot in `ink-3` Note type: numbered notes keyed to reference marks (the mark in claret, 600) above a single "Source:" line. Every exhibit states its sources.

### Sheet (table of figures)
- **Header:** sticky within its wrapper, paper ground, 1px ink rule beneath, 600 weight, figures right-aligned, first column left.
- **Rows:** 26px with a hairline; label column pinned. `total` rows go 600 with a 1px ink rule above. `ratio` rows are indented and in `ink-2`. `indent` rows indent.
- **Section band:** a `panel-strong` band, 11px, 600, uppercase with 0.02em tracking, `ink-2`, a `rule-strong` line beneath. The band is a table row label, not a standalone eyebrow.
- **Projected columns:** `panel` ground.
- **Reference mark:** a raised claret numeral after a row label, keyed to a note at the exhibit's foot.

### Figure cell
A full-height button, right-aligned. States by source (see the Source Form Rule). **Hover:** `panel-strong` ground if it is a button. **Selected:** `claret-tint` ground with a 1px inset claret edge. **Base case** in a sensitivity table: reversed (ink ground, paper text), claret when also selected; its row and column headers go 600. **Moved:** a 4px `moved` square ahead of the figure that settles in from 2.2x over 200ms and stays until the next edit. **Editing:** an input on `input-tint` with a 1px inset blue edge. **Invalid:** `error-tint` with a 1px inset error edge and a small error flag above the cell. **Focus:** keyboard focus ring inset by 2px.

### Rail and company bar
Claret shell. The rail lists views as 32px items: secondary text, hover raises to `shell-raised`, the current view reversed to `shell-ink` ground with shell text at 600. The company search is a 36px field on `shell-raised` with a `/` key hint; its results list is paper with the active row in `claret-tint`. The bar holds name and ticker, the price with its date and a 52-week range drawn as a hairline with a 2px tick, the Downside, Base, Upside case control (the current case reversed like a rail item), and undo, redo and reset as 32px icon buttons.

### Segmented control
A 1px `rule-strong` frame around 26px options; the selected option is reversed (ink ground, paper text, 600). Used where an exhibit has a choice of a few visible options (projection horizon).

### Notice
A 2px-cornered box in `panel`, `warning-tint` or `error-tint` with a matching border and an icon (info, triangle, circle), so tone is carried by icon and wording as well as colour. An optional text button sits at the right.

### Text button
A 28px, 2px-cornered, paper button with a `rule-strong` border and 600 text. Hover goes to `panel-strong`, press to `rule`. It is the only button style in the work area.

### Sources panel (signature)
A 300px `panel` column at the right: a 44px header, the selected figure's label and period, its value at Title size, a rule, the origin in 600 ("Reported in a filing"), then details (filing, period, tag, link; or the formula; or the stated assumption basis) in a two-column list. A footer legend shows each figure form with a sample. When nothing is selected it says how to select one.

### Leader (signature)
A one-pixel claret hairline from the selected figure to its entry in the sources panel, drawn in the page's own coordinates on half pixels. It leaves along the rule under the row, runs to an elbow near the work area's right edge, then to the value in the panel. It draws in over 180ms when the reader picks a figure and is simply present for the figure a view opens on. It is shown only while both ends are on screen.

### Football field (range chart)
One floating bar per method on a shared price axis with hairline gridlines and the market price as a vertical ink rule. Rows are labelled in text with a basis line beneath, so identity never depends on colour. Valuation bars are `chart-range`; market context is `chart-context`. Values at the bar ends are in text ink, never inside the bar. The bar is a hit target the full row height and opens a tooltip.

### Motion
State changes only, 150 to 200ms. The leader draws, the change mark settles, the controls change ground. Reduced motion removes both animations. Nothing animates at rest or on load.

## Do's and Don'ts

### Do:
- **Do** give every exhibit a takeaway title computed from its data, and a "Source:" line at its foot.
- **Do** mark each figure by its origin in form and colour together, and add a legend entry for any new form.
- **Do** use one figure size per table (12.5px, 82% width, tabular lining digits) and carry rank with weight, rule, band or reversal.
- **Do** show negatives in parentheses, percentages to one decimal, multiples to one decimal with an "x", per-share amounts to two decimals, and a missing value as an em dash with a stated reason.
- **Do** keep claret for selection, the current item and the leader line; keep blue for editable inputs and green for filed figures.
- **Do** design the dark theme per role on the hue-14 wine-black ground, and check chart colours against both grounds.
- **Do** put text-bearing controls at 2px corners and 26px to 36px heights, with 1px hairline borders.
- **Do** pair every status colour with an icon or words.

### Don't:
- **Don't** build a fintech dashboard of metric tiles, or a terminal costume (no monospace display, no phosphor greens on black).
- **Don't** put shadows on surfaces at rest; use them only for things that float over the page.
- **Don't** wrap content in cards or round the corners past 2px.
- **Don't** vary figure size inside a table to show importance.
- **Don't** let a chart replace the table it summarises; every chart value also appears in a figure cell that can be selected.
- **Don't** use claret, blue or green for decoration, and don't carry meaning by colour alone.
- **Don't** show zero for a missing line.
- **Don't** introduce a second typeface; width and weight are the system's range.
