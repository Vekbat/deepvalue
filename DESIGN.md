---
name: DeepValue
description: A live banker's pitch book on pink paper. Salmon newsprint, a wheat rail, warm black ink, claret held back for selection, and every figure marked by where it came from.
colors:
  shell: "oklch(0.914 0.031 64)"
  shell-raised: "oklch(0.958 0.024 63)"
  shell-rule: "oklch(0.82 0.03 62)"
  shell-ink: "oklch(0.29 0.006 56)"
  shell-ink-2: "oklch(0.46 0.01 56)"
  paper: "oklch(0.966 0.022 63)"
  panel: "oklch(0.946 0.026 64)"
  panel-strong: "oklch(0.92 0.03 64)"
  rule: "oklch(0.875 0.022 63)"
  rule-strong: "oklch(0.72 0.02 60)"
  field-border: "oklch(0.6 0.016 58)"
  ink: "oklch(0.29 0.006 56)"
  ink-2: "oklch(0.45 0.01 56)"
  ink-3: "oklch(0.51 0.012 56)"
  input: "oklch(0.445 0.13 253)"
  input-tint: "oklch(0.935 0.03 245)"
  sourced: "oklch(0.46 0.11 155)"
  claret: "oklch(0.443 0.168 10)"
  claret-tint: "oklch(0.925 0.04 20)"
  warning: "oklch(0.5 0.12 55)"
  warning-tint: "oklch(0.93 0.05 70)"
  error: "oklch(0.5 0.19 29)"
  error-tint: "oklch(0.93 0.045 30)"
  moved: "oklch(0.746 0.171 52)"
  chart-range: "oklch(0.5 0.15 10)"
  chart-context: "oklch(0.64 0.014 60)"
  shell-dark: "oklch(0.24 0.008 56)"
  shell-raised-dark: "oklch(0.3 0.01 56)"
  shell-rule-dark: "oklch(0.36 0.012 58)"
  shell-ink-dark: "oklch(0.955 0.022 63)"
  shell-ink-2-dark: "oklch(0.81 0.03 60)"
  paper-dark: "oklch(0.285 0.009 56)"
  panel-dark: "oklch(0.315 0.011 56)"
  panel-strong-dark: "oklch(0.35 0.013 58)"
  rule-dark: "oklch(0.39 0.015 58)"
  rule-strong-dark: "oklch(0.53 0.02 60)"
  field-border-dark: "oklch(0.65 0.024 60)"
  ink-dark: "oklch(0.955 0.022 63)"
  ink-2-dark: "oklch(0.85 0.03 60)"
  ink-3-dark: "oklch(0.77 0.03 58)"
  input-dark: "oklch(0.8 0.1 248)"
  input-tint-dark: "oklch(0.38 0.055 250)"
  sourced-dark: "oklch(0.82 0.12 155)"
  claret-dark: "oklch(0.82 0.085 45)"
  claret-tint-dark: "oklch(0.4 0.045 42)"
  warning-dark: "oklch(0.86 0.12 80)"
  warning-tint-dark: "oklch(0.39 0.05 80)"
  error-dark: "oklch(0.79 0.15 25)"
  error-tint-dark: "oklch(0.36 0.075 25)"
  moved-dark: "oklch(0.82 0.15 70)"
  chart-range-dark: "oklch(0.695 0.12 38)"
  chart-context-dark: "oklch(0.56 0.01 60)"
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
  sources-bar:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    height: "40px"
    padding: "0 16px"
  page-index-link:
    textColor: "{colors.claret}"
    typography: "{typography.body}"
  directory-link-ticker:
    textColor: "{colors.claret}"
    typography: "{typography.body}"
    height: "32px"
  text-field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 8px"
  text-field-invalid:
    backgroundColor: "{colors.error-tint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 8px"
  remove-control:
    textColor: "{colors.ink-3}"
    rounded: "{rounded.control}"
    size: "20px"
  rail-foot-control:
    textColor: "{colors.shell-ink-2}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 8px"
  exhibit-title-lead:
    textColor: "{colors.ink}"
    typography: "{typography.title}"
  exhibit-title:
    textColor: "{colors.ink}"
    typography: "{typography.head}"
  text-button-disabled:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink-3}"
    rounded: "{rounded.control}"
    height: "28px"
    padding: "0 10px"
  text-area:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 8px"
    width: "60rem"
  text-area-read-only:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink-2}"
    rounded: "{rounded.control}"
    padding: "6px 8px"
  text-area-invalid:
    backgroundColor: "{colors.error-tint}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "6px 8px"
  reading-row-failed-figure:
    textColor: "{colors.ink-3}"
    typography: "{typography.table-figure}"
  reading-row-failed-verdict:
    textColor: "{colors.error}"
    typography: "{typography.body}"
  memo-page:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    width: "68ch"
  memo-caveat-number:
    textColor: "{colors.claret}"
    typography: "{typography.body}"
    width: "1.25rem"
  memo-figure-unsupported:
    textColor: "{colors.error}"
---

# Design System: DeepValue

## Overview

**Creative North Star: "The Live Pitch Book"**

Every screen is a page from a banker's pitch book that happens to be live: an exhibit with a takeaway for a title, the evidence beneath it, and its sources at its foot. The palette is the pink paper of the financial press: the work area is a salmon newsprint (`#fff1e5`), the shell (the rail and the company bar) a wheat one shade deeper, the ink a warm near-black, claret is held back for what is selected and for the valuation bars, and an oxford blue marks what the analyst may change. Nothing on the page is dark by default. There are no cards, no metric tiles and no resting shadows. Hairline rules and tinted bands do the dividing, and the square 2px corner is the only corner.

The system exists to make a number defensible. Where a figure came from is told by form as well as colour: read from a filing or a market price is green and upright, derived is italic, estimated is italic with a ring after it, computed by a model is plain ink, the analyst's own input is blue with a dotted underline, and a model's override is blue with a solid one. Words the analyst typed (a deal's target, its acquirer) are an entry: plain ink, set left. A selected figure draws a one-pixel claret leader to its entry in the sources panel. Density is high and the scale is fixed: this is a tool read at one distance, at a desk, beside a spreadsheet.

The dark theme is the same paper printed in negative: its ground is the light theme's warm ink (a charcoal at hue 56, never blue and never black), its ink is the salmon of the paper, and salmon also marks the current item, the selection and the valuation bars. It is designed per role, not derived by inverting values.

**Key Characteristics:**
- One grotesque family (Archivo) with a width axis: normal width for text, a narrower cut (82%) for every figure.
- One figure size per table; rank is carried by weight, rule, band and reversal, never by size.
- Claret is the house colour: selection, the current case, the leader line, reference marks, the valuation bars (salmon in dark). The shell is wheat, not claret.
- Blue, green and ink are the modelling colour code and are never used for decoration.
- Flat at rest. Shadow appears only on surfaces that float over the page.
- Amounts are always $ millions; negatives are in parentheses; a missing figure is an em dash, never zero.
- Seven views in one world: Overview, Financials, Comps, Precedents, DCF, LBO, Memo. Comps and Precedents reuse the exhibit, the sheet and the figure cell; they add fields, text cells and sample data, not a new vocabulary. The two features that use Claude (reading a deal from an announcement on Precedents, and the Memo) stay inside the same world: they add a multi-line field, a result table of sentences and a page of prose, and every figure Claude returns is checked by the app and shown in the same source forms.
- Sample data is always named as such and never drawn as a real method.
- A figure Claude gives that the app cannot find is struck through where it stands, in a quiet or an error ink. It is never hidden, softened or counted.
- What a view has made (a written memo, a pasted announcement and its reading) is kept while the company is open, so leaving a view to change an assumption does not discard it. A session is also kept per company in the browser and offered back, with a way to start again.
- The front door is the same world, not a marketing page: the landing page is one display line, the search, and a working table of every company the app values, to filter, sort, chart and set side by side, each with its logo, then a plain account of how the app is built. The 404 page and the share image are drawn from the same rail, rules and tokens.
- Words are plain and exact: industries by their plain names, dates as "Dec 7, 2026" everywhere, models by their name ("Claude Sonnet 5.5"), and "DCF" and "LBO" spelled out in the lead titles that introduce them.

## Colors

A restrained palette on pink paper: a wheat shell that frames the work, a salmon ground with warm black ink, claret kept for selection, and three functional hues (oxford blue, jade green, ink) that tell the reader where each figure came from. Values are OKLCH and are normative in the frontmatter; each theme assigns every role and components use roles only. Dark values carry a `-dark` suffix.

### Primary
- **House Claret** (`claret`, hue 10): selection, the current case on the bar, the leader line, reference marks after row labels, links to filings, the valuation bars in charts. In dark the role is the paper's salmon, deepened (`claret-dark`, hue 45), so the selection is salmon on the warm charcoal.
- **Claret Tint** (`claret-tint`): the wash behind a selected figure and the active option in the company search list.

### Secondary (the shell)
- **Wheat Shell** (`shell`): the rail and the company bar, a shade deeper than the paper, with warm black ink (`shell-ink`); in dark, a charcoal a step below the paper with salmon ink. `shell-raised` is lighter than the shell in both themes: a field or a hovered item is a well of the paper's own tone, never a darker tan. A `shell-rule` hairline edges the rail (its bottom on a phone) and the company bar, so the frame holds against a paper this close in tone. The browser's own bar on a phone (theme-color) takes the shell's colour in each theme. A paired set carries the chrome: `shell-raised` for fields and hover, `shell-rule` for hairlines, `shell-ink` for text and the reversed current item, `shell-ink-2` for secondary text.

### Tertiary (the modelling code)
- **Analyst Blue** (`input`): the analyst's own assumptions, caret colour, the default focus ring. A dotted underline marks an editable input; a solid one marks a value overridden for one model only. `input-tint` is the field behind a cell being edited.
- **Filing Green** (`sourced`): a figure read directly from an SEC filing, and a share price taken from a market data source (the cell's source kind is "market"). Upright, no underline.

### Neutral
- **Salmon Paper** (`paper`): the work area and the sticky table header ground.
- **Deeper Salmon Panel** (`panel`): the sources panel, projected-year columns, the info notice. `panel-strong` is the section band and hover ground.
- **Warm Black Ink** (`ink`, `ink-2`, `ink-3`; salmon in dark): text, computed figures and the heavy rule under table headers (`ink`); secondary labels (`ink-2`); quiet text, notes, not-available dashes (`ink-3`).
- **Rule** (`rule`, `rule-strong`): the hairline under every table row; the stronger line under section bands, the sources bar and the sheet's top edge. `rule-strong` stays a hairline colour and is not used to edge a control.
- **Field Border** (`field-border`, light `oklch(0.6 0.016 58)`, dark `oklch(0.65 0.024 60)`): the edge of anything the reader types into or presses: text and date fields, selects, the multi-line field, the segmented control's frame and the text button. It is darker than `rule-strong` so the edge of a control holds at least 3:1 against paper and panel, where a hairline need not.

### State
- **Warning** (`warning`, `warning-tint`), **Error** (`error`, `error-tint`): notices, a cell entry that failed validation, and a form field the last attempt found wrong (error border and tint). Always paired with an icon and words; a wrong field is tied to the message by `aria-invalid` and `aria-describedby`. Error ink is also the colour of a verdict in the reading table that says a figure was not found, and of a figure in the memo's prose that the app cannot find among the model's results; the figure is struck through in both, and a title, a tooltip and screen-reader text say why, so colour is not the only carrier.
- **Moved Amber** (`moved`): the 4px change mark ahead of a figure the last edit moved.
- **Chart** (`chart-range`, `chart-context`): claret (salmon in dark) for valuation ranges, a warm taupe grey for market context. The two are set apart in lightness so red-weak vision separates them; both pass the dataviz validator against their theme's paper.

### Named Rules
**The Source Form Rule.** A figure's origin is told by form and colour together: green upright (reported, or a market price), ink italic (derived), ink italic with a ring (estimated), ink upright (model), blue dotted (input), blue solid (override), dash (missing). An entry (something typed that is not a figure, such as a name) is plain ink upright and set left as words. Colour is never the only carrier. A new kind of figure gets its own form, not a new hue.

**The House Colour Rule.** Claret (salmon in dark) means "this is what you are looking at": the selection, the current case, the leader, the reference mark. It does not decorate. Blue is only for what the analyst may change; green is only for what a filing states.

**The Negative Print Rule.** The dark theme is the pink paper printed in negative: a warm charcoal ground at hue 56 (paper at L 0.285 or above, never blue, never near black), the rail a step below it, and the paper's salmon as the ink, the selection and the bars. It is designed per role, not derived by inverting the light values.

## Typography

**Display / Body / Figure Font:** Archivo (self-hosted variable, weight 100 to 900, width 62% to 125%, with ui-sans-serif and system-ui as fallbacks). Upright in Latin and Latin-ext; italic in Latin only, because italic is used for figures alone.

**Character:** One grotesque carries the whole interface. Width does the work a second family would: normal width for text, a narrower cut for numerals so wide tables fit, with tabular lining digits so columns align.

### Hierarchy
- **Title** (600, 22px, tight leading): the lead exhibit of each view and the selected figure in the sources panel. On a phone the lead title steps down to Head.
- **Head** (600, 18px, snug): every other exhibit title, a full-sentence takeaway computed from its own data, balanced, at most 78ch wide.
- **Lead** (600 in the shell wordmark and prices, 15px): the product name, the share price, the landing page's one-paragraph intro and the 404's explanation (both 400, in `ink-2`), and the company name in the bar on a phone. On desktop the company bar's h1 is Head (18px), on the scale. The memo's summary paragraph is also set at this size, but at weight 400 with relaxed leading, because it is prose and not a label.
- **Body** (400, 13px, 1.45): interface text, descriptions, controls, form fields. Descriptions sit in `ink-2`. In the memo the section headings are Body at 600 (not Head), and paragraphs are Body with relaxed leading.
- **Table figure** (400, 12.5px, 1.3): all figures in a table, at one size per table. Width 82%, tabular lining digits. Row labels return to normal width.
- **Note** (400, 11px): source lines, exhibit notes, shell data lines, the legend, axis ticks, chart basis lines, form field labels (with their unit hint in `ink-3` after a middle dot). The table section band uses this size at 600 weight, uppercase, with 0.02em tracking.

### Named Rules
**The Pretty Wrap Rule.** Running text (`p`, `li`, `dd`) sets `text-wrap-style: pretty`, so a paragraph never ends on one short word; only the style is set, so text that must stay on one line keeps its no-wrap. Exhibit descriptions hold to 62ch, exhibit titles are balanced and at most 78ch, the landing intro is 68ch, and the 404's explanation 60ch.

**The One Size Per Table Rule.** Inside a table every figure is 12.5px. Rank is carried by weight (600 on totals and the base case), the rule above a total, a tinted band, and reversal, not by size.

**The Narrow Figures Rule.** Figures take the 82% width cut with tabular lining digits; text inside a table of figures goes back to 100%, and a column of words (target, acquirer, date) is set left at normal width, cut short with an ellipsis past 10rem. A figure outside a table (price, selected-figure display, chart values) uses the same `figures` treatment.

**The Takeaway Title Rule.** An exhibit title is a sentence stating what the exhibit shows, computed from the exhibit's own data. It is never a label such as "Overview". The reader exhibit's title is computed from its reading (the target, the acquirer, how many figures were found in the text); the memo's title is the memo's own headline, with its figures traced like any other in the memo. Before there is a reading or a memo, the title says what the exhibit will do or, in a copy with no key, that it cannot.

**The Prose Figures Rule.** A figure inside running text keeps the narrow face and its source form (market green, input blue with a dotted underline, derived italic, model upright) but sets proportional lining digits, no padding and no fixed width, so the sentence reads as a sentence. It stays on one line with the punctuation that follows it. A figure in prose is a control that opens the fact it was matched to in the sources panel.

## Layout

A three-column shell: a 232px rail (14.5rem), a flexible work area, and a 300px sources panel (18.75rem). The page scrolls as a document; the rail, the company bar (min 64px) and the sources panel are sticky. The work area has 24px side padding, 20px top, and exhibits separated by a 32px foot. Where two exhibits sit side by side the column gap is 32px.

Breakpoints are written in rem, not px, so they follow the reader's text size: 47.5rem (760px), 73.75rem (1180px), 68.75rem (1100px) and 82.5rem (1320px), with 73.8125rem (1181px) as the min-width that is the far side of 73.75rem. Responsive behaviour is by max-width. Below 82.5rem side-by-side exhibits (Overview, DCF, LBO) stack. Below 73.75rem the sources panel leaves its column and becomes a bottom sheet (max 46dvh) that rises only when a figure is selected. Until then a persistent Sources bar, 40px high, sits at the foot of the screen (see Sources bar); the page keeps the sheet's height as bottom padding while it is open. Between 761px and 1180px the company bar's controls (price, case control, undo, redo, reset) take a full row under the name; the 52-week range hides below 56rem (896px). Below 47.5rem the shell collapses to one column: the rail becomes a bar (search, then the views as one row that scrolls sideways with no scrollbar; the current view is scrolled into reach, and a 2.5rem fade marks whichever edge has more views beyond it, both edges when both do), the company bar folds to two rows, the rail's foot (data lines, theme, disclaimer) moves to the page foot, tables give their label column 7.5rem to 42vw and wrap, and the chart's label column narrows to 7.5rem. The landing page's tear sheet is two columns (chart, then key figures at 17 to 22rem) and goes to one below 68.75rem; its three-column account of how the app is built does the same.

The chart's own layout answers to its own width, not the window's: a container query at 34rem switches how values are placed (see the football field). A form's fields sit in a four-column grid (28px fields, 16px by 12px gaps) that goes to two columns below 73.75rem and one below 47.5rem; a field's label sits above it, and a single field with a short label may sit inline beside its button in the exhibit's actions.

Table rhythm: rows are 26px (section bands 24px), cell padding 10px, row labels pinned left at a 13.5rem minimum on desktop (9rem minimum in the compact form, for a table with many columns, such as the deal table, where a long label wraps at 11rem), `nowrap` figures, one hairline under every row. A table's header sticks to the page, under the company bar, while the page scrolls; the shell measures the bar's height and hands it to the table as an offset (`--sheet-sticky-top`), and an exhibit's anchor scrolls to just below it. A table scrolls sideways only when it overflows its column by more than the 24px gutter; once it does, its header sticks to the table's own wrapper instead. It then fades at whichever edge has more columns beyond it (3rem on the right; 2.5rem on the left, starting after the pinned row labels so the labels are never faded), and the fade goes when the last or first column is reached. On a phone a statement opens scrolled to its latest columns, and the peer table to its rightmost columns.

Text that is prose, not a table, is set to a measure: the memo page is 68ch wide and sits at the left of the work area, the announcement field and the reading table are at most 60rem, and a note under them 78ch. A view's own work (the memo, the pasted announcement and its reading, whether a deal was added) is held by the workspace and outlives the view: it is there when the reader comes back from another tab, and it goes when the company is closed.

Density is deliberate and uniform. There are no card gutters, no hero spacing, and no whitespace used as decoration.

## Elevation & Depth

Flat at rest. Depth is carried by tonal layering and rules: the shell is darker than the work area, the sources panel is a cooler tone with a hairline at its left edge, and each exhibit opens with a 1px ink rule. Shadow appears only on surfaces that float over the page.

### Shadow Vocabulary
- **Dropdown** (`box-shadow: 0 8px 24px -8px var(--float-shadow)`, a warm `oklch(0.3 0.03 50 / 0.25)`): the company search list.
- **Tooltip** (`box-shadow: 0 6px 18px -6px var(--float-shadow)`): the chart bar's hover tooltip.
- **Rising sheet** (`box-shadow: 0 -12px 32px -12px var(--float-shadow)`): the sources sheet below 73.75rem (1180px).
- **Selection edge** (`box-shadow: inset 0 0 0 1px claret`): a selected cell. It is an outline, not a shadow.

### Named Rules
**The Flat At Rest Rule.** No resting surface has a shadow. A shadow means "this sits over the page right now", and a soft diffuse one at that.

## Shapes

Square. One corner radius, 2px (`rounded.control`), on every control, text field, select, notice, tooltip and list (the native date picker and checkbox keep the browser's own form). Inner options of a segmented control use 1px so they sit inside the 2px frame. The only round forms are the 5px ring that marks an estimated figure and the dots of marks. Borders are 1px hairlines; there are no cards, no pills and no clipped silhouettes. The football-field bar is a 14px-high rounded-control strip on a hairline grid, with an ink tick and a paper ring for the marked point.

## Components

### Exhibit
The unit of the book. A 1px ink rule on top, a takeaway title (Title for the lead, Head otherwise), an optional `ink-2` description, optional actions to the right, the evidence, and a foot in `ink-3` Note type: numbered notes keyed to reference marks (the mark in claret, 600) above a single "Source:" line. Every exhibit states its sources. A long word in the title, description or foot (an XBRL tag, an accession number, an address) wraps anywhere rather than widen the page on a phone; the evidence does not, so a figure is never broken. A title may be computed from a result (the reader exhibit's title names the target, the acquirer and how many figures were found) or be the memo's own headline, whose figures are selectable.

### Sheet (table of figures)
- **Header:** sticky to the page under the company bar (to its own wrapper once the table scrolls sideways), paper ground, 1px ink rule beneath, 600 weight, figures right-aligned, first column left.
- **Rows:** 26px with a hairline; label column pinned. `total` rows go 600 with a 1px ink rule above. `ratio` rows are indented and in `ink-2`. `indent` rows indent.
- **Section band:** a `panel-strong` band, 11px, 600, uppercase with 0.02em tracking, `ink-2`, a `rule-strong` line beneath. The band is a table row label, not a standalone eyebrow.
- **Projected columns:** `panel` ground.
- **Reference mark:** a raised claret numeral after a row label, keyed to a note at the exhibit's foot. It is sized in em from the label it follows (0.8em, 0.72em on a phone), not from the scale. It also marks a deal's stated source: a letter (a, b, ...) keyed to a note "Target: source" at the foot of the deal table.
- **Text cells:** words in a table of figures (a name, a date) are set left at normal width and carry their source kind as an entry; the column header is left too.
- **Compact form:** a table with many columns gives its label column 9rem instead of 13.5rem, and wraps a long label at 11rem.
- **Row remove control:** a 20px, 2px-cornered icon button (a 12px cross in `ink-3`, `panel-strong` ground on hover) sitting beside the row's label, kept on the label's first line when the label wraps. It is the only per-row action.

### Figure cell
A full-height button, right-aligned. States by source (see the Source Form Rule). **Hover:** `panel-strong` ground if it is a button. **Selected:** `claret-tint` ground with a 1px inset claret edge. **Base case** in a sensitivity table: reversed (ink ground, paper text), claret when also selected; its row and column headers go 600. Reversal is kept for the cell that is the answer: the DCF's exit-multiple grid is not reversed out unless the exit multiple is the method in use, because the grid values the terminal year on the exit multiple alone, so its centre is the headline value only when that is the method in use. **Moved:** a 4px `moved` square ahead of the figure that settles in from 2.2x over 200ms and stays until the next edit. **Editing:** an input on `input-tint` with a 1px inset blue edge. **Invalid:** `error-tint` with a 1px inset error edge and a small error flag above the cell. **Empty input:** an input with no value yet is shown as a field to fill: its dotted blue underline at least 3.25rem wide, so the cell reads as a place to type. **Focus:** keyboard focus ring inset by 2px.

### Rail and company bar
Wheat shell. The rail lists views as 32px items: secondary text, hover raises to `shell-raised`, the current view reversed to `shell-ink` ground with shell text at 600. The company search is a 36px field on `shell-raised` with a ⌘K key hint (Ctrl K off a Mac; ⌘K or Ctrl K reaches it from anywhere, and the hint is hidden on a touch screen); its results list is paper with the active row in `claret-tint`, at least 21rem wide so it may reach past the rail; a company that does not open carries a second line in Note type, `ink-3` (`ink-2` on the active row), saying why. The bar holds name and ticker, the price with its date and a 52-week range drawn as a hairline with a 2px tick, the Downside, Base, Upside case control (the current case reversed like a rail item), and undo, redo and reset as 32px icon buttons. Where no market source has a price, the bar holds a typed price field instead (an input: dotted underline in shell ink). Between 761px and 1180px its controls take a full row under the name, and the 52-week range hides below 56rem. The company name is Head size (Lead on a phone). The rail's foot, below the data lines, holds two 32px ghost controls in secondary shell ink: Export to Excel (download icon, label changes while it works or fails) and the theme control, then the disclaimer. On a phone the foot moves to the page foot.

### Segmented control
A 1px `field-border` frame around 26px options; the selected option is reversed (ink ground, paper text, 600). Used where an exhibit has a choice of a few visible options (projection horizon).

### Notice
A 2px-cornered box in `panel`, `warning-tint` or `error-tint` with a matching border and an icon (info, triangle, circle), so tone is carried by icon and wording as well as colour. An optional text button sits at the right. A long word in its text wraps anywhere, as in an exhibit's foot.

### Text button
A 28px, 2px-cornered, paper button with a `field-border` border and 600 text. Hover goes to `panel-strong`, press to `rule`. **Disabled** (while Claude is working): the border drops to `rule`, the text to `ink-3`, hover does nothing, and the cursor stays default; the label changes to the present tense ("Writing the memo", "Reading the text") and the button carries `aria-disabled`. It is the only text-bearing button style in the work area: view links, import and download, the form submits (Add a peer, Add the deal), the Claude actions (Read the terms, Add this deal to the table, Write the memo, Write it again), "Load the sample deals", the restored-session notice's "Start again" and a notice's action all use it. The work area's other buttons are icon-only (the row remove control) or are the figure cell (in a table or inline in prose), the chart bar and the segmented option; the shell's ghost buttons stay in the shell.

### Fields
A labelled text field is a 28px, 2px-cornered paper field with a 1px `field-border` border, 8px side padding, `ink` text and `ink-3` placeholder. The label sits above it in Note type, `ink-2`, with an optional unit hint in `ink-3` after a middle dot ("Enterprise value · $ millions"); one short field may carry its label inline to its left. A figure field is right-aligned in the figure treatment (narrow, tabular). The date field and the select are the same 28px field around the browser's own picker; the select lists plain words. Focus is the global blue 2px ring. **Invalid:** the field takes an `error` border and `error-tint` ground and carries `aria-invalid`, tied by `aria-describedby` to an error notice placed above the fields, so the message is read before the fields it concerns. Changing any field clears the state. The ticker field uppercases as typed and suggests from a list without the browser's arrow.

### Multi-line field
The announcement field on Precedents is the field recipe stretched to six rows: a 2px-cornered paper field, 1px `field-border` border, 8px by 6px padding, `ink` text, at most 60rem wide, global blue focus ring, no spell-check, and the browser's own resize handle. Its label sits above in Note type with the limit as a unit hint ("Announcement text · up to 400,000 characters"). **Read-only** while Claude is reading: the text drops to `ink-2` and the field stays in place (it is read-only, not disabled, so it keeps its place in the tab order and is still readable). **Invalid:** an `error` border and `error-tint` ground, `aria-invalid`, tied by `aria-describedby` to the error notice placed above the label, which states the problem (empty, or over the limit with the count); the hint under the button stays neutral (Note type, `ink-3`) and is also in the description, and typing clears the state. The button sits below the field with the hint beside it.

### Reading result table (signature)
The result of reading a deal from text is not a Sheet: its cells hold sentences and quoted passages, which a table of narrow figures would cut. It is a plain table at most 60rem wide under a 1px `ink` rule, one `rule` hairline under every row, rows top-aligned. Three columns: the figure's name in `ink-2` (with its unit), the figure itself right-aligned in the narrow tabular figure (600 and `ink` when found), and a text cell holding the app's verdict in words ("Found in the text"), the passage Claude read it from in curly quotes in `ink-2`, and a basis note in Note type, `ink-3`. A figure the app did not find in the text is struck through in `ink-3`, and its verdict is rewritten in `error` at 600 ("The passage is in the text, but this figure is not in it, so the figure is not added."); a figure the text does not state is a dash in `ink-3`. Under the table: any note from the reading, then the Add button beside a Note-type line saying who read it and that the app, not the model, checked it. A sentence above the table says what is known (announcement date, consideration) and how many figures are held back.

### Memo page (signature)
The memo is prose set on the page, not in cells. One column 68ch wide. The summary is at Lead size (15px, 400, relaxed leading, `ink`). Each section is a Body-size 600 heading and paragraphs of Body text with relaxed leading. The caveats come last, under a `rule` hairline, headed "Before relying on this", as numbered notes in `ink-2`: the number in claret at 600 in a 1.25rem gutter, never a bullet, matching the numbered notes at an exhibit's foot. The attribution line (who wrote it, from what, and that it is an educational tool) is in Note type, `ink-3`. Above the page, one plain line in `ink-2` says that all figures were found, and that the check is made by the app, not by Claude.

### Figure in prose
Each figure in the memo, in the title included, is a selectable figure (`button.cell.cell-inline`) in its source form: market green upright, input blue with a dotted underline, derived italic, model upright. It uses proportional lining digits and no padding, and the line may break after it but never between it and the full stop or comma that follows. Selecting it opens the fact it was matched to in the sources panel, with the leader; a figure that matched a fact given only in words opens that fact's wording. A figure the app cannot find among the model's results is struck through in `error` (`.memo-unsupported`), with its unit, is not a control, and says why in its title and to screen readers ("not in the model's results", or "no longer in the model's results"). The memo's first figure is selected when the view opens where there is room for the panel.

### Stale memo
When the model changes after a memo was written, the figures the model has moved away from are struck through in place, and one warning notice above the page says how many of the memo's figures no longer match (or that all still match but what it says may not). It also names any figure that was not in the results even at writing. It replaces the line that says all figures were found; the two are never shown together. There is exactly one "Write it again", a text button in the title row, and no second one in the notice. In the facts table beneath, a figure that moved since writing carries the Moved mark.

### Facts list
Beneath the memo, an exhibit titled with the count of figures and notes the memo is written from. A Sheet of one column ("As given to Claude"), with a section band for each method (company, DCF, LBO, comps, precedents, notes) and each figure a cell in its source form, selectable like any other. The facts that are words and not figures are listed under a "Given in words" heading in a two-column list of hairlined rows (label in `ink-2`, wording in `ink`), at most 78ch.

### Claude at work
Both features show the same three things while a request is out: the action button is disabled and in the present tense; a visible status line in `ink-2` says what is happening ("Claude is writing the memo from the 28 figures and notes below.", "Claude is reading the text. This usually takes a few seconds."); and the result area carries `aria-busy`. The status line is a polite live region (`role="status"`) that is hidden visually when idle but still announces the arrival ("The memo is written: 28 figures, all found in the model's results."). A failure is an error notice above the result, in one form whether the reader's to fix or the server's.

### A copy with no key
Where the app has no Anthropic key the action is not offered. An info notice says what a key enables and that what follows is saved real output; below it sits the saved result in the same recipes as live ones, with its attribution saying it was saved and on which date. On Precedents the saved announcement is a read-only bordered `panel` box (max 10rem tall, scrolling) headed by a line saying the text was invented for the example. A saved memo does not follow changes the reader makes.

### Checkbox
A native 14px checkbox accented in ink (a control, not a selection, so not the house colour), with its label in body type to its right, in a "Show" row above the chart. It turns a method on or off in the chart only; the tables beneath do not change.

### Sources panel (signature)
A 300px `panel` column at the right: a 44px header (with a clear control while a figure is selected), the selected figure's label and period, its value at Title size **in the source form it has in its table** (green, italic, blue dotted, ring and so on, so the panel never loses what the table said), a rule, the origin in 600 ("Reported in a filing"), then details (filing, period, tag, link; or the formula; or the share price's source and date for a market price; or the stated assumption basis; or the note on an entry) in a two-column list. Long filing tags and formulas wrap anywhere to stay inside the panel. Dates read "Dec 7, 2026".

**The calculator's tape.** A computed figure (derived or model) shows the arithmetic behind it under its formula: one row per term, each term set in its own source form (a reported term green, a derived one italic, an assumption blue dotted), each with its operator (+, minus, times, divided by) in a narrow column at the left and the operator read out by a screen reader; each term is applied to the running result in turn; then a 1px `ink` rule and the result named, in 600, with an equals sign. It is a table of figures at the table size, with the figures right-aligned.

**Legend and keys.** A footer legend, "How figures are marked", shows each figure form with a sample and ends with a keys line in Note type, `ink-3` ("Keys: arrows move between figures, Enter edits, Esc cancels or clears, ⌘Z undoes, ⌘K searches."). Beside the page the legend is always open. Where the panel is a sheet it folds behind its heading, which carries a ChevronRight icon that turns down when open. On a page where nothing can be edited (the landing page) the legend is read-only: it omits "Changed for one model only" and "Moved by your last edit", and the keys line names only arrows, Esc and ⌘K. **Esc** clears a selection (and with it the sheet), unless a field or a menu is taking the key. When nothing is selected the panel says how to select one. One polite live region, always present and hidden visually, announces a selection in a single line (label, period, value and origin), so the panel is not read out whole on every move.

### Sources bar (signature of the narrow layout)
Below 73.75rem the panel is not beside the page, so a persistent bar, 40px high, sits fixed at the foot of the screen: `panel` ground, a 1px `rule-strong` rule above, "Sources" in 600 and "· select any figure to see where it comes from" in `ink-2`, and an ArrowUp icon at the right. It opens the panel on the view's headline figure: it scrolls that figure into the middle of the screen and selects it. When a figure is selected the sheet rises from the bar and covers it (the bar is then inert and hidden from assistive technology). The sheet is at most 46dvh, edged by a 1px `rule-strong` rule, and while it is open its height is given to the page as scroll padding so a figure reached by keyboard is never left under it. Wide enough for the column, the bar is not shown.

### Leader (signature)
A one-pixel claret hairline from the selected figure to its entry in the sources panel, drawn in the page's own coordinates on half pixels. It leaves along the rule under the row, runs to an elbow near the work area's right edge, then to the value in the panel. It draws in over 180ms when the reader picks a figure and is simply present for the figure a view opens on. It is shown only while both ends are on screen. Where the panel is a sheet, the line runs to the sheet's top edge (measured where the sheet comes to rest, never under it) instead of to a value in a column.

### Football field (range chart)
One floating bar per method on a shared price axis with hairline gridlines and the market price as a vertical ink rule. Rows are labelled in text with a basis line beneath, so identity never depends on colour. Valuation bars are `chart-range`; market context is `chart-context`. The bar is a hit target the full row height and opens a tooltip. Values are in text ink, never inside the bar, and are placed one way for every bar of a chart, chosen by the chart's own width (container query at 34rem): on a wide chart the low value sits beside the bar's left end and the high value beside its right end; on a narrow one a single "low to high" label sits above the bar, centred and held inside the plot. The valuation methods (DCF, LBO, comps, precedents) each have their figure in a table beneath the chart, and the bar selects that figure; the chart never stands in for its table. Method toggles (checkboxes) refit the axis to the methods left on.

### Sample data
A method built on invented sample deals is never drawn as a real one: its bar is outlined (1.5px) and hatched at 135 degrees in `chart-range` on a transparent ground, a line under the chart says what the hatch means, and it takes no part in the title's count or overlap. Sample data is named as such in four places: the exhibit title, the table's section band, the bar's label and caption, and each figure's source text. A warning notice above the table says the deals are invented.

### Landing page (signature surface)
The first page is a market map, not a pitch (rebuilt Dec 10, 2026 as a dashboard, then as a map, then reworked the same day after a two-agent review). A slim sticky wheat bar holds the wordmark, the company search, the count of companies with a US flag, "Upload a report" and the theme switch (on a phone the theme switch and "Upload a report" move to the colophon). The page's name is an `sr-only` h1. Below the bar is one lead exhibit holding every company, built so the field starts in the first screen (about 290px down at 1440x900, about 420px on a phone):
- **Title and description:** a takeaway computed from the rows in view ("59 Health Care companies; the value is above the share price for 22 of the 52 with one"; each company's value is its own headline method, the DCF for an operating company, excess return, net asset value or sum of the parts for a bank, insurer, REIT or holding company) on one line, and a one-line description that changes with the view (zoomed, it names the sector and says how to narrow or go back). The lead exhibit's header runs wide (up to 150ch). On a phone the description is `sr-only`: the legend and labels say the same. A Map / Spread / Chart / Table segmented control sits at the exhibit's right.
- **Filters:** one wrapping row of 28px controls edged in `field-border`: a sector popover of checkboxes with counts, an industry select, a market-value select, a segmented "Any value / Value above price / Below", and a "More filters (n)" popover holding the multiples and growth fields and the three checkboxes (below book value; under review; list those that do not open). On a phone the row folds behind one "Filters (n)" button. Below it, "Screens": the five ready-made screens (the last, "Below book value", keeps companies priced under their book value per share; when none is left it says so, and names how many banks and insurers in view do not open yet) as 28px buttons edged in `field-border`, each with the count it would keep in `ink-3`; hovering or focusing one dims every company it would drop. On a phone the screens are one row that scrolls sideways. A screen clears the other filters and sets its own, and shows as pressed (claret edge, `claret-tint`) while the filters are exactly its own. The view lives in the address (`view`, `colour`, `size=equal` and every filter). A deliberate change (view, sector, screen, select) pushes a history entry, so Back steps back through views; a typed figure replaces the entry it is in.
- **The field** (map, spread and chart): every company is one tile (`.field-tile`, a link to its page) in all three views. Tiles are placed by `transform` and sized by `width`/`height`, so changing the view, a filter or the sector glides each tile to its new place over 480ms on `cubic-bezier(0.16, 1, 0.3, 1)`, each tile setting off up to 140ms after the leftmost (a wave across). A tile filtered out fades where it was; one coming back appears where it lands and fades in. Labels and axes slide with the tiles. Nothing is placed before the field knows its width (the server sends a placeholder of the map's height). Under reduced motion the tiles jump and only fade. Above the field: the colour select, "Sized by market value / All one size", "Every sector" when zoomed, the "Following" tag when a company is followed, and the legend.
  - **Legend:** nine swatch buttons, each over an `ink-3` bar of how many companies sit at that step, with words at each end. Hovering or focusing a step lights its companies and dims the rest to 16%; clicking locks it ("Show all" lets go; a change of companies or figure lets go too). The line under the scale has a fixed width, so the steps never move under the pointer: "Centred on the median of the N, value", or the step's range and count.
  - **Colour scale:** a stepped diverging scale centred on the median of the companies in view, not on zero, because the median value sits about 22% below the price. Each side is measured on its own: the outer step below begins at the 10th percentile and above at the 90th, and steps begin at 15%, 40%, 70% and 100% of that side's reach (a side with no spread borrows the other's). Sienna (`--map-lo-1..4`) is below the median and teal (`--map-hi-1..4`) above, with `--map-mid` at the centre. Steps 1 and 2 carry the ink and steps 3 and 4 carry `--map-on-strong`. Each step is set per theme (in dark the strong steps are light, at lightness .42/.50/.71/.80), and all reach 4.9:1 or better. A company without the figure is hatched (`panel` with 1px `rule` stripes at 135°).
  - **Map:** a squarified treemap of sectors by total market value (or count, "All one size"), each company inside its sector by its own value. Every sector is drawn at least 2.5% of the area so the smallest can be seen and named; the note under the field says which are drawn larger than their value. Each sector sits under a 20px label button: a swatch in the step of its median, the name at 650 (it shrinks first), then the count (from 120px) and the median (from 200px) in `ink-3`. Selecting a sector label zooms in: the sector is laid out by sub-industry, with a line above the field giving its median, middle half, a small range bar and "Value above the price for x of n". A sub-industry label narrows to that sub-industry. A tile shows what fits: the logo, name and figure from 88x76px; the logo and ticker from 44px; the logo alone from 20px; otherwise only the colour. On a phone (under 640px) the sectors stack across the full width, largest first, each at least 60px tall.
  - **Spread:** a beeswarm of the colour figure, each company a round tile (its logo in a ring of its colour once 18px across) sized by market value, nudged off the centre line until none touches; where some find no room the bubbles are drawn smaller (up to four rounds) until all do. "All one size" covers more of the area so the discs carry logos. The axis trims 2% at the bottom and 6% at the top (pinned there as "or less" / "or more"); EV / EBITDA, P / E and P / B run on a log axis, where a multiple of nothing or less is counted with those without the figure. Dashed `ink-3` median rule, an `ink-2` rule at "Value equals the price" ("Value = price" upright on a phone), hairline ticks. A single company still has a place.
  - **Chart:** any two of the eleven figures (selects for "Up" and "Across", plus "Colour"), with axes over the middle 96% of the values, a log scale for market value, per-share figures and the two multiples, and dashed median rules named at their ends. With 60 companies or fewer in view each point is the company's logo, eased apart so none hides another; above that, a small dot in its colour, and up to eight of the outermost named in `ink` on a paper halo. With eight or more in view, each quarter around the medians carries its count in a corner. Those beyond the axes are named in the note under the field.
  - **Card:** hovering, focusing or tapping a tile shows a paper card beside it (logo, name, ticker and industry, any note, "Valued by" and the method, then its figures in source forms: an operating company's value, EV / EBITDA, P / E, growth and margin; a bank's, insurer's, REIT's or holding company's value, P / E, P / B, yield and return on equity; and always the figure the field is coloured by. A figure a kind lacks is a dash with the reason in its title, never a zero), then a ruled foot: "Open", "Compare" (up to four; it fills the compare strip) and "Follow". The card sits outside the field's clip, is measured to stay inside it, and stays while the pointer crosses onto it (120ms grace). On touch the first tap shows the card; a second tap opens the company; a new view, filter or Escape closes it.
  - **Follow:** a followed company carries an ink tag with its ticker above its tile through every view, and the "Following" tag above the field gives its figure, or says why it is not in this view (filtered out, no figure). Following one from the extremes strip also scrolls to it.
  - **Keyboard:** the field is one Tab stop (a roving tile); the arrow keys move to the nearest tile that way, Home and End to the first and last; Enter opens. Each tile is named "name, ticker: figure value". A focused tile gets a 3px ink outline and shows its card.
  - **Search:** the search announces the company it is on (`company-preview`, with whether the reader moved there with the arrow keys). The map outlines that tile and shows its card; it scrolls only when the reader arrowed to it, never while typing.
- **Under the field:** the note line ("About this view: …"), then the extremes strip: the three highest and three lowest on the colour figure (those under review left out) as small bordered pills with logo, ticker and figure; hovering one lights its tile, clicking follows it. Then the medians band: one `panel` band under a `rule-strong` line, "Medians of the 423" and seven figures at 600. In the table view the medians sit above the table.
- **Table:** sticky ink-ruled sort header held under the bar (`top: calc(3.5rem + 1px)`), 44px rows with logo, name and source-form figures, columns giving way as the page narrows, a "Sort by" select below 56rem (in the screens row). Compare (up to four, ticked in the table or from a card) sits above the field with a 2px claret top rule; its "Valued by" row names each company's own method, so a bank sits beside an operating company each on its own value, and a figure one lacks is a dash with the reason.
- **Foot:** the exhibit's source line, then the colophon (three columns on the figures, the models and Claude) with the disclaimer and "Logos provided by Logo.dev".

### Not found page
A link that leads nowhere lands in the rail's shell: the name, the search (focused here, because the page's only job is to find a company), the theme and the disclaimer at the rail's foot. The main column has a Title heading ("There is no page at this address"), a 60ch explanation in Lead size, `ink-2`, with claret underlined links, and under a 1px `ink` rule the featured companies as a wrapping row of claret tickers, then a link to the directory on the first page. No illustration. A company that is listed but does not open (not covered, or its data being prepared) gets the same page: the reason as its Lead paragraph, a short hairlined list (ticker, industry, index date, a link to its filings), then the featured companies. On a phone these pages carry the rail's foot (theme, disclaimer, legal links) at the page foot.

### Share image
The picture a shared link shows (1200 by 630) is drawn at build time from the app's own page: a 300px wheat rail at the left with the name and the view names in warm black, paper at the right with a 2px `ink` rule and a computed-style takeaway title, four football-field bars of one saved company (the first the 52-week range in `chart-context`, the rest in `chart-range`), and the four source forms as samples (green, italic, blue dashed in place of dotted, ink) with their meanings. It uses Archivo instances (regular, 600, 600 italic) and the light theme's tokens converted to hex, since the image renderer reads no CSS and no OKLCH; hex is for this one file only, and its bar values are saved data typed into the file, not a read of the model.

### Page index
On a long view (DCF, LBO) an "On this page:" line sits under the lead title in `ink-2`, with the exhibits further down as claret links, underlined with a 40%-claret rule that goes to full claret on hover. It is a `nav` labelled "On this page", wraps rather than scrolls, and each target exhibit's scroll margin clears the sticky company bar.

### Restored-session notice
A session is kept per company in the browser. When work from an earlier visit is back on opening, one info notice at the head of the view (at most 68ch) says whose work it is and when it was left ("as you left it on Dec 7, 4:12 PM": assumptions, peers, deals and any memo), that it is kept in this browser only, and that Undo takes the assumptions back to where the page opens, with a "Start again" text button at its right. It goes once the analyst carries on, or on Start again.

### Skip link
"Skip to the work" is the first control on every workspace page: hidden until focused, then a paper box with a 600 label fixed at the top left, over the shell. It goes to the work area.

### Not on the chart
A method the chart cannot draw is named in a line above the chart, not left out silently: "Not on the chart: precedent transactions." in 600 `ink`, then the reason in `ink-2`. Where the cause is that there are no deals yet, a "Load the sample deals" text button sits beside it; the deals it loads are marked as samples throughout (see Sample data).

### Motion
State changes only, and each is a settle, not a flourish. Nothing animates at rest or on load, and the figure a view opens on is simply there. Tracing a figure is one gesture in three parts:
- **The leader draws** from the figure to the panel over 180ms (`cubic-bezier(0.16, 1, 0.3, 1)`).
- **The source settles into the panel** over 160ms, with no delay, from opacity 0.35 and a 3px rise, never from nothing, so a change of figure never shows an empty panel.
- **Below 73.75rem the sheet rises** from the Sources bar over 220ms, from where the bar sits (a translate of the sheet's height less 2.5rem), so it grows out of the bar instead of arriving from off the screen.
- **The change mark** settles in from 2.2x over 200ms, and stays until the next edit.
The legend's chevron turns a quarter turn when its disclosure opens; nothing else transitions. **Reduced motion** keeps every change visible without travel: the leader, the moved mark, the source and the sheet each fade in instead (120ms, 160ms, 120ms and 140ms), and nothing slides, draws or scales.

## Do's and Don'ts

### Do:
- **Do** give every exhibit a takeaway title computed from its data, and a "Source:" line at its foot.
- **Do** mark each figure by its origin in form and colour together, and add a legend entry for any new form.
- **Do** use one figure size per table (12.5px, 82% width, tabular lining digits) and carry rank with weight, rule, band or reversal.
- **Do** show negatives in parentheses, percentages to one decimal, multiples to one decimal with an "x", per-share amounts to two decimals, and a missing value as an em dash with a stated reason.
- **Do** keep claret for selection, the current item and the leader line; keep blue for editable inputs and green for filed figures.
- **Do** design the dark theme per role on the warm charcoal ground (paper at L 0.285 or above, never blue, never near black), and check chart colours against both grounds.
- **Do** put text-bearing controls at 2px corners and 26px to 36px heights, with 1px hairline borders.
- **Do** pair every status colour with an icon or words.
- **Do** name sample data as sample in the title, the band label, the bar's caption and each figure's source text, and draw its bar hatched and outlined.
- **Do** place chart values the same way for every bar of a chart, by the chart's own width.
- **Do** tie an invalid field to an error message above the fields with `aria-invalid` and `aria-describedby`.
- **Do** set words in a table of figures left at normal width, and put a row's remove control beside its label.
- **Do** use the text button for every text-bearing action in the work area, and disable it with a present-tense label while the work is out.
- **Do** strike through a figure Claude gave that the app cannot find, in place, in error ink with its unit, and say why in words; the check is the app's, and the page says so.
- **Do** give every Claude request a visible status line that is a polite live region, and mark the result area `aria-busy`.
- **Do** set prose at a 68ch measure, with caveats as numbered notes keyed in claret, and put figures in prose in their source form with proportional digits.
- **Do** let a table that overflows its column by more than the 24px gutter fade at whichever edge has more columns, starting the left fade after the pinned labels, and let its header stick to the page under the company bar otherwise.
- **Do** edge every field, segmented control and text button in `field-border`, and keep `rule-strong` for hairlines.
- **Do** write breakpoints in rem, and give the narrow layout its Sources bar so the panel is never out of reach.
- **Do** set a computed figure's arithmetic in the sources panel as a tape: each term in its own source form, applied in turn, a rule, then the result named.
- **Do** keep every motion to a settle of 160 to 220ms (the leader 180, the source 160, the sheet 220, the moved mark 200) and give each a fade of 120 to 160ms under reduced motion.
- **Do** write dates as "Dec 7, 2026", model names as "Claude Sonnet 5.5", industries by their plain names, and "DCF" and "LBO" spelled out in a lead title.
- **Do** give the front door and the 404 the rail's own shell, and prove claims on the landing page with a count, a date and a source line.
- **Do** keep the landing page's display size (`.landing-display`, up to 48px) to its one headline; nothing in the app uses it.
- **Do** show a company's logo on a white 2px tile with a `rule` hairline ring wherever the company is named as a choice (the first page's table and compare, the search list, peers' rows, the company bar, the featured list), from Logo.dev by ticker, with the company's initial on `panel-strong` where there is none; it is decorative beside the name, never instead of it. Credit Logo.dev in the first page's foot and say the logos imply no endorsement.
- **Do** treat flags as the one colour on the landing page that carries no meaning of the app's own, at 12 to 16px with a hairline ring, beside words that say what they mark.

### Don't:
- **Don't** build a fintech dashboard of metric tiles, or a terminal costume (no monospace display, no phosphor greens on black).
- **Don't** put shadows on surfaces at rest; use them only for things that float over the page.
- **Don't** wrap content in cards or round the corners past 2px.
- **Don't** vary figure size inside a table to show importance.
- **Don't** let a chart replace the table it summarises; every chart value also appears in a figure cell that can be selected.
- **Don't** use claret, blue or green for decoration, and don't carry meaning by colour alone.
- **Don't** show zero for a missing line.
- **Don't** draw sample data as a solid bar, or count it among the methods.
- **Don't** size a reference mark from the scale; it follows its label in em.
- **Don't** introduce a second typeface; width and weight are the system's range.
- **Don't** put sentences or quoted passages into a Sheet; a result of words gets the plain reading table.
- **Don't** hide, soften or silently drop a figure that failed the check, and don't show a second "Write it again".
- **Don't** use bullets for caveats, or a figure's colour alone to say it failed.
- **Don't** build the landing page as a headline over a button and a row of feature cards; the table of companies is the page, under one display line and the search.
- **Don't** reverse out the DCF exit-multiple grid unless the exit multiple is the method in use.
- **Don't** let a hairline colour (`rule-strong`) stand as the edge of something to type in or press.
- **Don't** focus the search on load on the landing page, or leave a phone user with no way to reach the sources panel.
- **Don't** travel or scale under reduced motion; fade.
- **Don't** repeat the share image's hex values or its dashed stand-in for a dotted underline anywhere else; they exist because the image renderer reads no CSS.
