---
version: 1
slug: "src-app-page-tsx"
primary_target: "src/app/page.tsx"
related_targets: []
---

# Landing page

**Superseded on 2026-12-10 by the owner's direction:** "Think of this page as a clean dashboard I should be able to filter and analyze the companies in some way", with logos for every company on every page, and the traced-figure panel removed as taking space without adding value. The first page is now the search and one table of all 408 companies (filters in the address, medians, compare up to four, a scatter of any two figures), described in DESIGN.md under "Landing page". The tear sheet, the logo wall, the upload band and the evidence ledger are gone from it; each company's own page still traces every figure. Visitor mode for this surface is now **Operate**. The text below records the earlier build.

**Rebuilt again on 2026-12-10, at the owner's ask** ("this needs to be a visual spectacle first"): the first screen is now a market map of every company as a logo tile, sized by market value and coloured by a figure against its median. The same tiles glide into a spread (beeswarm), a logo chart and the table. The hero is gone, and the search sits in a slim sticky bar. DESIGN.md under "Landing page" describes it. Mode stays **Operate**: the spectacle is the data itself, at full density.

Amendments after the build (2026-12-08), each a deliberate departure from the text below:

- **2026-12-10: the page is a market map** (see DESIGN.md, "Landing page"). The tear-sheet contract below is superseded. After a two-agent review (reviews/landing-map-shortlist.md in the owner's Claude folder) the map was reworked: the field starts in the first screen, filters fold on a phone, the map is a keyboard group with a roving tile, the colour scale measures each side of the median on its own, the legend isolates a step, screens preview what they keep, sectors zoom into sub-industries, a company can be followed across views, and tiles move in a wave and fade in place.

- **The search is not focused on load.** The audit found that autofocus skips a screen-reader user past the headline. The search stays the primary action by its place at the head of the rail, with ⌘K to reach it from anywhere.
- **"Open in the app" is a bordered text button**, the world's own control, so it never outweighs the search.
- **The legend on this page is read-only:** it names only the forms and keys that occur on a page where nothing can be edited.

Scope: the root route `/`, the first page a visitor sees. Visitor mode: **Persuade**. Build path: code-led (no image generation was used; the owner was away and asked not to be consulted, so the dealt lead of the structure roll was taken without a decision round).

## Job and audience

Two visitors. The evaluator (a recruiter or hiring manager at a firm where finance and AI meet) has a couple of minutes and no key: they must understand what this is, believe it is real and careful, and see it work. The analyst arrives with a company in mind and wants to open it. When they pull apart, the analyst's action wins: the company search is the page's primary action, working, in the first viewport.

Proof on hand, and nothing else: 25 saved companies with real SEC figures; every figure traced to a filing or a formula; the deal reader's evaluation (58 of 58 fields on six SEC announcements, none invented, claude-sonnet-5-5, Dec 8, 2026); 1,134 tests; the Excel export recalculating to the app's value in Excel. No testimonials, user counts, logos or invented claims.

## Direction contract

THESIS: The landing page is a live tear sheet: one real company valued on a single printed page, its figures in their source forms and each traceable to its filing or formula. It refuses the category default of a headline over a button and a row of feature cards.

OWN-WORLD: The established world in DESIGN.md, unchanged: the claret shell as masthead rail with the search in it, cool paper ground, Archivo with narrow figures, exhibits ruled in ink with takeaway titles and source lines, figures in source forms (green reported, italic derived, blue dotted input), claret selection and leader, claret reference marks, no cards, no shadows at rest.

STORY: The visitor understands that the app values a US-listed company by five methods on SEC filings and that every number says where it came from. They believe it because the tear sheet is working, not pictured: a real football field and real figures, one selected with its filing shown beside it. They then search for a company or open one of the 25.

FIRST VIEWPORT: Left, the shell rail: name, the company search (focused, the primary action), five tear-sheet companies to switch between, the disclaimer. Main, at 1440x900: a computed takeaway title as the headline, naming the company, its range across the methods and the market price with its date (no kicker above it), then the tear sheet in two columns. On the left, the football field for that company; on the right, its key figures as selectable source-form cells, the headline figure selected with its source note and a leader. Below the fold: how a number is traced, the evidence ledger, how it was built, all 25 companies.

FORM: Tear sheet (position 5 of 7 on my ranked list; the evidence ledger, position 6, joins below the fold). seed:b8f879e014536826

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Signature interaction: selecting any figure on the tear sheet moves the source note and its leader to that figure, as in the workspace. Motion grammar: the workspace's own (see DESIGN.md's Motion): the line draws and the source settles on a selection, none on load; under reduced motion each change fades in rather than travels, so it is still marked.
