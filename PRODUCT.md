# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary: the analyst.** A finance professional or serious student running a real valuation of a US-listed company. They know the methods and the vocabulary (WACC, EBITDA, sources and uses, IRR) and do not need them explained. They arrive with a company in mind and want a defensible range, the assumptions behind it, and the ability to change those assumptions and see what moves. When the needs of different audiences pull apart, the analyst wins.

**Secondary: the evaluator.** A recruiter or hiring manager at a firm working where finance and AI meet, with a couple of minutes and no API key. They are served by seeing a tool that works for the analyst, not by screens tuned to impress them. A landing page addresses them directly.

## Product Purpose

One place to value a company by every core method, off the same financials: discounted cash flow, trading comparables, precedent transactions, leveraged buyout, and a football field that sets the results side by side against the 52-week trading range.

It exists as a portfolio piece for roles at the intersection of finance and AI. That sets three requirements that are not negotiable:

1. It works for a stranger with no API key. Opening the link gives a full valuation.
2. It uses AI inside the product, not only in how it was built.
3. It looks and feels finished.

Success is an analyst trusting a number on screen enough to defend it, and an evaluator concluding in two minutes that the person who built this understands both valuation and how to ship software.

## Positioning

**Every number is traceable.** Each reported figure links to the SEC filing and tag it came from; each derived figure states the formula that produced it. Where a line could not be found, or had to be estimated, the product says so instead of showing a zero. This is the lead claim, and the one that gets emphasis when space is tight.

Supporting facts, each true and each secondary to the above:

- One search runs every method on one set of financials and one set of operating assumptions. A model can override a shared assumption, and the product shows where it has.
- The AI features show their evidence: extracted deal terms carry the quoted passage behind each field, and extraction accuracy is measured against known deals and published.
- No sign-up and no key are needed to use it.

## Operating Context

- The work is a single company at a time. The analyst searches once and moves between methods for that company.
- The content is numbers in tables: historical statements, projections by year, debt schedules, sensitivity grids, peer and deal tables. Charts support the tables; they do not replace them.
- Assumptions are edited in place and results recompute at once. The analyst compares cases (bear, base, bull; downside, base, upside) and expects undo.
- The finished work leaves the product as one Excel workbook, because that is where an analyst's model is reviewed and reused.
- Sessions are long and at a desk, on a laptop or external monitor. Tablet and phone must work; they are not where the work is done.
- Financial statements come from SEC EDGAR. Prices come from a market data provider. The risk-free rate comes from the US Treasury. The equity risk premium and industry betas come from Aswath Damodaran's published data, shown with its publication date.

## Capabilities and Constraints

**Confirmed and built**

- DCF engine: WACC build-up, perpetuity-growth and exit-multiple terminal value with blending, mid-year convention, stock-based compensation add-back, sensitivity tables, reverse DCF, implied multiples, bear/base/bull cases.
- LBO engine: sources and uses, revolver, PIK interest, management rollover, interest and tax circularity, IRR and MOIC, three sensitivity grids.
- Statements for any US-listed company that files US GAAP data with the SEC: five fiscal years, eight quarters and last twelve months, each number with its source.
- Demo mode: the members of the S&P 500 index the app covers, with saved data and saved prices, used automatically when nothing is configured. All 500 open; each company's state (covered, covered with a note, on a different lens, or marked for review with the driver named) is in `src/data/universe/companies.json`; the 25 featured companies each have a hand-picked set of five or six peers saved beside them.
- Data warnings for every line that is missing, estimated, or inconsistent.
- Trading comparables, precedent transactions (entered by hand, imported from CSV, or read by Claude from pasted announcement text, keeping only figures found in the text), a football field of every method, and one combined Excel export.
- A valuation memo written by Claude from the model's own results, with every figure in it traced to the result it came from.

**Constraints**

- DCF and LBO in this form do not fit banks, insurers, REITs or holding companies, so each opens on a method of its own: banks on an excess return on tangible book, REITs on net asset value, insurers on an excess return on book, and the asset managers and Berkshire Hathaway on a sum of the parts.
- Companies that do not file US GAAP data with the SEC (most foreign filers) cannot be loaded.
- AI calls run on the server; no key reaches the browser. With no key, AI features show saved output for demo companies and say what a key enables.
- AI-generated content is always labelled as such. The memo states no figure that was not supplied to it.
- A visible disclaimer is required in the product: educational tool, not investment advice.

**Terminology**

- Use the terms an analyst uses, unabbreviated on first appearance in a view: enterprise value, equity value, EBITDA, unlevered free cash flow, WACC, terminal value, IRR, MOIC, LTM, net debt.
- Amounts are stated with their unit ($ millions or $ billions). Negative numbers, percentages and multiples each have one consistent form throughout.

**Undecided**

- The product's name is DeepValue, chosen by the user on 2026-12-08 (it was "Valuation Toolkit" until then). The mark is a plumb line dropped through a statement's lines to a weight: the value sounded beneath the price. It is drawn in `src/components/shell/Wordmark.tsx`.
- Whether saved demo prices may be committed to a public repository, given the price provider's terms.

## Brand Commitments

None yet. There is no confirmed name, logo, or voice beyond what the terminology above requires. The name is to be chosen by the owner before publishing.

## Evidence on Hand

- Real financial statements for the covered members of the S&P 500 index in `src/data/demo/` (counted in `src/data/universe/companies.json`), each number traced to an SEC filing.
- Reference data with publication dates in `src/data/reference/`.
- Engine outputs for 21 fixed cases in `tests/golden/`.
- A test suite of 595 tests covering the engines, the data mapping and the saved data.

Absent, and not to be invented: testimonials, user counts, customer logos, press, benchmarks against other tools, and any claim about AI extraction accuracy before the evaluation set has been run.

## Product Principles

1. **Show where it came from.** A number with no visible source is unfinished. Provenance is part of the figure, not a detail behind it.
2. **Never a silent zero.** Missing, estimated and inconsistent data is said plainly, next to the number it affects.
3. **The analyst's time is the budget.** Density, keyboard reach and predictable placement beat explanation and decoration. Nothing is taught that the user already knows.
4. **One company, one set of facts.** Every method reads the same financials and the same shared assumptions; a difference between models is always deliberate and always visible.
5. **Claims are checkable.** What the product says about itself, including about its AI, is backed by something the reader can inspect.

## Accessibility & Inclusion

No product-specific requirement was established. Dense numeric tables and colour-coded charts make two needs foreseeable: meaning must not rest on colour alone (positive and negative, editable and computed, one series and another), and every table and control must be usable from the keyboard.
