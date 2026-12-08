---
version: 1
slug: "src-app-company-ticker-page-tsx"
primary_target: "src/app/company/[ticker]/page.tsx"
related_targets: ["src/app/company/[ticker]/layout.tsx"]
---

# Company workspace

Scope: the workspace for one company and every tab inside it (Overview, Financials, DCF, Comps, Precedents, LBO, Football field). Visitor mode: **Operate**. Build path: code-led.

Amendments after the build (2026-12-08), each a deliberate departure from the text below, which is kept as first written:

- **Seven views, and not the seven first listed.** Overview, Financials, Comps, Precedents, DCF, LBO, Memo. The Overview is the football field: it leads with the chart of every method, so a separate view would repeat it. Memo was added with the Claude features: a short note written from the model's results, with every figure in it checked against them by the app.
- **Reading a deal from its announcement** is an exhibit on Precedents, under the deal form: pasted text in, the terms out, each figure beside the passage it was read from and struck through when the app cannot find it there.
- **A view's own work outlives the view.** A written memo and a pasted announcement stay for as long as the company is open, so leaving a tab to change an assumption does not discard them.
- **Export sits in the rail's foot**, with the theme control, not in the company bar. The bar has no room for it at the design width once the price, the case control and undo are in it.
- **No units control.** Amounts are in $ millions throughout, stated in every table header.
- **A share price can be typed** in the company bar, and peers' prices in the Comps table, when no market data source supplies them.
- **Sample deals** on Precedents are invented, loaded only on request, and drawn on the chart as a hatched bar that takes no part in the comparison.

Decisions in this brief were made without a decision round: the owner asked for no further questions and delegated the choices. Each is open to being overruled.

## Job and audience

An analyst arrives with a company in mind, at a desk, with a spreadsheet open in the next window, and stays for a long session. They want a defensible value range, the assumptions behind it, and to see what moves when they change one. They know the vocabulary and want none of it explained.

## Outcome and proof

- Primary task: reach a valuation range for one company across the methods, then test it by editing assumptions.
- Success: they would defend any number on screen, because they can see where it came from.
- Product truth to show: every reported figure resolves to an SEC filing and tag; every derived figure states its formula; missing and estimated lines are said plainly.

## Scope and boundaries

- Production screens, fully interactive. Light and dark themes, each designed.
- The root route is a separate surface (a landing page, Persuade mode, built later) and is not covered here.
- Anti-goals: a fintech dashboard of metric tiles; a terminal costume; teaching copy; charts that replace the tables they summarise; meaning carried by colour alone.

## States and ranges

- Company name 3 to 45 characters; ticker 1 to 5. Revenue from under $100 million to over $700 billion, so units switch between $ millions and $ billions per company, stated in every table header.
- Statements: 5 fiscal years plus last twelve months; 8 quarters. Projections: 5, 7 or 10 years. Sensitivity grids 9 by 9 (DCF) and 5 by 5 (LBO). Debt schedule 2 to 6 tranches. Data warnings 0 to 6 per company.
- States that matter: loading a company; a line that is missing (shown as a dash with a reason, never zero); a line that is estimated; a series on mixed bases; a bank, insurer or REIT searched; a foreign filer; the SEC rate-limiting; no price available; saved data in use; an assumption overridden locally; a model that returns an error (terminal growth at or above WACC); negative equity value.

## Interaction and layout

- Shell: a left rail with company search, the method list and the data-source and theme controls; a company bar across the top of the work area with identity, price, 52-week range, units and export; the work area below; a sources panel on the right that shows where the selected figure came from.
- Tables are the content. Editable cells are distinguishable from computed ones at a glance and by more than colour. Editing recomputes at once; undo and redo work everywhere; a figure that just moved stays marked briefly.
- Keyboard: arrow keys move between cells, Enter edits, Escape cancels, a shortcut opens search.
- Narrow screens: the rail collapses to a bar, the sources panel becomes a sheet, wide tables scroll sideways with the first column pinned.

## Constraints and open decisions

- One chart system across all tabs (the dataviz skill is loaded before any chart is built).
- Tabular figures, aligned decimals, one form each for negatives, percentages and multiples.
- Open: the product name (a working name is in use; nothing is designed around it). Open: whether prices are available in demo mode.

## Direction contract

THESIS: Every screen is a page from a banker's pitch book that happens to be live: an exhibit with a takeaway for a title and its sources at its foot. It refuses the fintech dashboard of metric tiles on dark navy, and its opposite, the terminal costume.

OWN-WORLD: A deep claret shell (rail and company bar) against a cool paper-white work area; a second, slightly cooler neutral for panels. Figures follow the modelling colour code: blue for the analyst's own inputs, near-black for computed values, green for figures read from a filing. One grotesque family with a width axis (Archivo): normal width for interface text, a narrower cut for table figures, all at one size per table, with rank carried by weight, rule and reversal. Hairline rules, square corners at 2px, no cards, no shadows on resting surfaces. Negatives in parentheses. Dark theme: the same roles on a wine-black ground, designed separately.

STORY: The analyst understands at a glance what the company is worth by each method against its price, believes it because each number names its source, and acts by changing an assumption and watching the ranges move.

FIRST VIEWPORT: Left, a 232px claret rail: search field at the top, the seven methods as a list with the current one reversed out, data source and theme at the foot. Top of the work area, a 64px company bar: name and ticker at 20px, price and date, the 52-week range as a thin bar with the price marked, units, and Export at the right. Below it, the Overview exhibit: a one-sentence action title at 22px stating the range against the price, then the football field at full width (one floating bar per method on a shared price axis, the market price as a vertical rule), then key figures as a table, and a source line at the foot. Right, a 300px sources panel. The primary action is the search field; within a company it is the first editable cell.

FORM: The pitch-book page, position 4 of 7 on the ordered list; seed:d23ff86e0ab90f1c. Signature move: the footnoted exhibit. Each panel carries an action title computed from its own data and a source line at its foot; selecting any figure draws a hairline leader from the cell to its entry in the sources panel, which names the filing, tag and period, or the formula. Raises, each named for its donor: state in form not hue, so editable, computed, sourced, estimated and missing differ by underline, weight and mark as well as colour (emission-line rail); every headline figure sits beside its evidence in the same view (monochrome product marketing); the link from a number to its source is drawn, at one pixel (centre-rail reference setting); one figure size per table (timetable slide rack); a figure that an edit moved holds a change mark until the next edit (boarding pass and gate board); every method is computed up front so moving between them never waits (vertical feed). Motion grammar: 150 to 200ms, state changes only; the leader draws from cell to source, the change mark fades.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
