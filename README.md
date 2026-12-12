<img src="src/app/icon.png" alt="" width="72" align="right">

# DeepValue Terminal

DeepValue is an open-source equity research workstation for investigating the assumptions behind a valuation. Screen 500 saved companies, follow a metric into the filing, change the peer set and take a linked model into Excel. DCF, reverse DCF, trading comparables, precedents and LBO analysis share the same company workspace. Banks, insurers, REITs and other specialist issuers use separate methods.

![Chemicals coverage and the Air Products valuation inspector](docs/terminal/screens/monitor-1440.png)

**Try the branch locally** with Node 24. From a fresh checkout run `npm ci`, then `DATA_MODE=demo npm run dev -- --port 3147`. Open [the terminal](http://127.0.0.1:3147/terminal). No account or API key is required. Open the [public app](https://deepvalue-app.vercel.app) or go directly to [DeepValue Terminal](https://deepvalue-app.vercel.app/terminal).

**Start with a question.** Press ⌘K or Ctrl+K and enter `Show valuation disagreements`. In this saved universe, 131 of 386 eligible operating companies have DCF and peer EV/EBITDA estimates on opposite sides of the close. Enter `APD`, inspect the capital spending assumptions and open **Peers**. IFF is excluded because its periods do not match. Removing Linde takes the median-implied equity value from $352.34 to $361.46 per share. Linde is the closest industrial gas peer. The change measures how much that one observation matters.

| Explore | What to look for |
| --- | --- |
| [December 12 model review](docs/terminal/VALUATION-REVISION.md) · [500-company comparison](public/valuation-changes-2026-12-12.csv) | Trace input changes and method switches. Stress each eligible DCF at a higher discount rate. |
| [Mobile monitor](docs/terminal/screens/monitor-390.png) · [Peer sensitivity](docs/terminal/screens/peers-390.png) | Saved filters, local notes, sector baskets and traceable issuer comparisons |
| [Research](docs/RESEARCH.md) · [Deals](docs/terminal/DEALS.md) | Compare dated disclosures, challenge assumptions and separate completed acquisitions from terminated agreements |
| [Excel](docs/terminal/EXCEL.md) · [Portfolio](docs/terminal/PORTFOLIO.md) | Change a peer price, inspect the valuation bridge or study dated positions with your own adjusted prices |
| [Architecture and data](docs/terminal/ARCHITECTURE.md) · [Verification and roadmap](docs/terminal/ROADMAP.md) | Reproduce the audit, understand the mixed dates and review remaining limitations |
| [90-second interview walkthrough](docs/terminal/DEMO.md) | A repeatable, keyless demonstration with public examples |

> Educational research software. Model differences are estimates, not realized returns. The saved snapshot combines different observation dates. It is unsuitable for a point-in-time backtest. Do not enter confidential information in a shared browser.

## The S&P 500 data

As of Dec 12, 2026, all 500 of the index's members open from saved data. Banks, REITs, insurers and the companies valued by their parts open on methods of their own: the 26 banks, lenders and brokers on an excess return on tangible book, with P/E and P/TBV against peers and bank deals beside it; 27 of the 28 REITs mostly on a net asset value at cap rates from same-type peers (each company's own price left out of its own cap rate), with FFO and AFFO read from the filings, EV/EBITDA leading for towers, data centres, Iron Mountain and Weyerhaeuser. Of these 53, 48 pass every check and 5 are marked for review with the driver named (American Express, Robinhood, Interactive Brokers, Rocket and Welltower). The 18 insurers open on an excess return on book (book excluding AOCI for life insurers, whose bond portfolios swing with rates), with the starting return checked against the range the family earns through the cycle, and P/E against peers leading for Assurant and Ameriprise; insurer deals sit beside it, life insurers' against life deals and property and casualty insurers' against theirs. Allstate and Progressive are marked for review. Veris Residential, which merged with AvalonBay in August 2026 (AvalonBay the accounting acquirer), opens on AvalonBay's history restated at the 2.793 exchange ratio and its own Q3 10-Q read from the filing's XBRL; it is marked for review because its last twelve months hold the combined company for 45 days, and until four full quarters after the merger it is left out of other REITs' peer pools. Blackstone, KKR, Apollo, Ares and Berkshire Hathaway open on a sum of the parts: each manager's fee business at a fee-related-earnings multiple (the other managers' median where three are saved, otherwise a default of 17.18x, with their implied multiples beside it), its balance-sheet investments, net accrued carry and any insurer it owns (Apollo's Athene at the life insurers' median price to book excluding AOCI); Berkshire's listed equities at market less the tax on the gain, its cash and Treasuries at face, its insurers' other investments at book less the float they owe (no underwriting franchise value by default), and its railroad, utilities, manufacturing and retail at peers' multiples. KKR displays a partial sum because its filing does not split $5.1 billion of investments and Global Atlantic’s investor book has yet to reconcile to the valuation basis. The share price comparison is withheld. The 15 fee businesses among the financials (insurance brokers, exchanges, asset managers and Coinbase) open like any other company, because their cash flows fit a DCF. Where their figures would otherwise include money that is not theirs, it is left out: clients' fiduciary cash, the cash of funds an asset manager consolidates, and an undrawn credit line. Of the 423 operating companies, 243 pass every check, 5 carry a note the app shows, 36 open on a different lens (regulated utilities, managed care insurers and CVS Health, which owns Aetna, and the captive-finance industrials GM, Deere and Caterpillar, whose pages lead with the comparables), and 139 are marked for review with the driver named (a data check or an output check failed, the value swings more than 15% when a classification threshold or the charges added back move a little, or the value is under half or over twice the price, the market pricing growth beyond the forecast, the discount rate, cash conversion or the margin path named as the driver: among them last twelve months that mix two bases after a business was spun off, the business named, a starting margin lifted by a one-off gain, capex far below depreciation, and a forecast whose fifth-year EBITDA is more than twice the last twelve months'). Every default DCF sits beside the growth and margin the share price implies. Where the defaults depart from the last twelve months, the page says why: a year-one EBITDA well above the twelve months' (a charge the filings did not tag), a chipmaker's revenue at the trough of its cycle, a commodity producer's tax rate that stays high every year, and a history restated for a spin-off, whose earlier years stay out of the margins. Prices are the close of Dec 8, 2026.

How it is built (`scripts/universe/`):

1. `universe:members` reads the index's constituents, checks every row against the SEC's own ticker list, folds share classes and marks the companies these methods do not fit.
2. `universe:capture` saves each company's statements from SEC EDGAR, with every figure traced to its filing. Companies that moved into a new holding company are read together with their predecessor; filings the SEC lists under a co-registrant subsidiary are recovered from it.
3. `universe:report` checks every company against the accuracy gates (history, traceable figures, a balanced balance sheet and a cash flow that sums, key lines, share counts, recency, models that compute) and flags what a banker would question.
4. `universe:peers` proposes peers by industry and size; each sector's sets were then reviewed by hand.
5. `universe:prices` saves every price at one day's close; a company the source gives no price for keeps its saved one.
6. `universe:betas` measures each company's and peer's regression beta, `universe:multiples` re-derives the peer multiples the comparables open on, and `universe:share` rewrites the share image's figures, so all three follow the new data.

How it was checked: investigators traced each failed gate to its cause and the fixes are general mapping rules, each with a test; 137 companies' figures were compared with their own 10-K statements; and the 69 default models a banker would question were reviewed one by one. `universe:facts` and `universe:statements` are the read-only tools used for that. Where the SEC's structured data leaves a figure out (a share class, a product line, a segment, a company's own tag), the filing's own XBRL is read instead, under a cited rule per company in `src/data/mapping/supplements.ts`: the 40 companies this covers include Visa, Hershey, Ford, Deere and Disney, whose company facts carry its total segment operating income in place of the consolidated figure. Captive finance arms (Ford Credit, PACCAR Financial, Textron Financial, NVR's mortgage banking) are left out of debt, cash and D&A, where the filings separate them. Two 2026 spin-offs, Honeywell Aerospace and Vylor, open on their parents' segment history before the spin. Betas blend two regressions against the S&P 500, two years of weekly returns and five years of monthly ones, half each (weekly alone for a peer listed under three years); the peer set's median, unlevered, adjusted toward 1 and floored at 0.5, is relevered at a target capital structure, the peers' median debt weight held at no more than half and at no more than the company's own plus 15 points, with Damodaran's industry betas as the fallback (`scripts/universe/betas.ts`). Stock splits after the latest balance sheet are applied, acquisitions completed since the last year end are flagged with a field for the acquired EBITDA, and managed-care investments backing insurance reserves are not counted as cash. When a business is sold or spun off part-way through a year, the next 10-Q restates last year without it while the last 10-K does not: the first quarter is put on the later filing's basis, and last twelve months built on the unrestated year are marked and the company sent to review with the business named (Honeywell's Aerospace Technologies, Aptiv's Electrical Distribution Systems, FedEx Freight, S&P Global's Mobility, IFF's Food Ingredients; `src/data/mapping/separations.ts`); a 10-Q that moves revenue to another tag is read across both when they give last year's span alike. A scheduled job (`.github/workflows/refresh.yml`, `npm run universe:refresh`) runs every week: it captures only companies with a newer 10-K or 10-Q than their saved data (and any whose SEC data lagged their filing), re-runs the gates, prices all 500 on one date, then betas, peer multiples (the sum-of-the-parts companies after the insurers whose figures they read), states and share figures. It lists the hand-read text figures a newer filing has made stale and the companies whose state changed or value moved more than 10%, and opens a pull request with that summary; a week with no new filings and no price change reports no change. Reviewed peer sets are never overwritten, and Sandisk's share split survives a re-capture.

## What it does

- **Financials.** Five fiscal years, eight quarters and the last twelve months, built from SEC EDGAR's XBRL data. Each figure is marked by where it came from: read from a filing, derived from filed figures, or estimated where a company does not report a line. Select any figure to see its filing, period and tag.
- **Any company, from its accounts.** Upload a listed company's annual report or 10-K from any exchange, or a private company's filed or audited accounts, as a PDF, web page, Excel workbook or CSV file. Claude reads the three statements out of it; the app checks every figure against the report's own text and opens the full workspace on the figures it found, each traced to its page and passage, in the report's own currency and with a starting set of peers from the nearest industry.
- **Shared assumptions.** One set of operating assumptions drives every model. A model can take its own value for a line, and the page says where it has.
- **Discounted cash flow.** Projections, WACC build-up, terminal value by perpetuity growth, exit multiple or a blend, sensitivity tables, and a reverse DCF against the share price. The company is valued at the share price's date: the part of year one already passed (the stub) is left out and every cash flow is discounted from that date, and the projection columns are headed by the twelve months they cover. Under the mid-year convention the perpetuity value is discounted N − 0.5 years and the exit-multiple value, a price at the end of year N, a full N years.
  - *Starting values a banker would recognise.* Beta is the peers' median regression beta, unlevered, adjusted toward 1 and relevered at a target capital structure (the peers' median debt weight, capped), with the industry's beta when fewer than three peers have one. With no share price, a company holding more cash than debt opens with no debt in its capital structure, and any other company with the industry's. The cost of debt is the risk-free rate plus the default spread for the rating the company's interest cover earns, not the coupon on old debt: the median of three years' cover, on EBIT with the one-off items out, with the spread held at no more than a B3/B−'s, the weakest single-B grade (an index member is a going concern; a CCC spread prices an expected default), and at no more than a Baa2/BBB's where EBITDA covers interest more than four times over the same years or in the latest of them (EBIT is after depreciation and the amortisation of acquired intangibles: Viatris, Baxter, International Paper; the last twelve months carry the interest on the debt as it stands now: DuPont after the Qnity spin-off), or where net debt is under 2.5 times the last twelve months' EBITDA (the middle of what S&P's corporate method calls intermediate financial risk, which anchors at bbb/bbb− for a business of satisfactory risk). A company with more cash than debt is rated on its interest net of interest income. The cost of equity is never below the cost of debt plus two points. Outside the US the risk-free rate is the local government yield less the country's default spread. Revenue growth starts from the history's compound rate, leaving out a year an acquisition's revenue arrived (and its first full year, when that is another step) and the years before a 10-K's restatement for a business sold or spun off. The perpetuity method leads, on a normalised final year (replacement capex equal to depreciation plus growth times net fixed assets, with working capital growing with revenue. The model excludes amortization of acquired intangibles from replacement capex), with long-run growth no higher than 2.5% or the risk-free rate of the company's currency; the exit multiple is the industry's EV / EBITDA, never the company's own, and a warning appears when the two methods differ by more than a quarter. Net debt nets cash and short-term investments; long-term investments count as cash too unless you untick it, or unless they are held against insurance reserves (managed care, and GE Aerospace's run-off insurance business), and the Overview shows the same net debt the bridge takes off. The equity bridge also takes off the pension deficit and, if you choose, lease liabilities, and adds equity-method stakes. Noncontrolling interests are taken off at their share of profit times the company's own P/E, as the market values them, with book value beside it. A valuation date can be set for an uploaded report. Shares are those outstanding on the latest filing's cover page, plus share awards and in-the-money options by the treasury method. Working capital is held as a share of revenue, the current assets and liabilities of a business held for sale left out, and the balance sheets before a 10-K's restatement for a separation too. The tax rate is the three years' effective rate, held at no less than 15%; where that averages above 35%, distorted by charges the tax authorities do not allow or tax on a separation, it is the company's own rate over its undistorted years, or 25% (federal plus state) without two of them.
  - *Adjusted EBITDA.* Restructuring charges, impairments and gains on disposals (selling a business included, where operating income bore the gain rather than the lines below it or discontinued operations) are read from the filings, and a reported-to-adjusted reconciliation on the Financials tab can be edited. A quarter whose operating margin jumps to more than one and a half times the other quarters' median, with no tagged gain to explain it and no seasonal twin, has the part above the median taken off as a one-off. Comparables, the buyout and the DCF's starting margins all read the adjusted figure. Under IFRS 16, rent is put back into EBITDA so a UK or European company is on the same basis as a US one.
- **Leveraged buyout.** Sources and uses, a debt package sized to what the company can carry (interest covered twice, interest covered 1.5 times after capital spending, 6x EBITDA at most), financing fees, a minimum cash balance, cash sweep, returns by case, and the price a sponsor could pay for a target return. Coupons rise with leverage on a rough leveraged-finance grid (BB at 4x, B below 6x), interest is tax-deductible only up to 30% of EBITDA, and the exit multiple starts at the lower of the entry multiple and the industry's. Minorities and other claims stay in place: they come off the price at entry and the proceeds at exit, and the minorities' share of profit is paid out of the cash flow each year. Above about $75 billion of enterprise value, larger than any buyout done so far, that price is drawn hatched on the football field for reference and left out of the conclusions.
- **Trading comparables.** Each of the 25 featured companies opens with five or six hand-picked peers in its own business (75 of them from outside the featured set, saved with their figures), and any other company with the set nearest its industry; four multiples with quartiles, and the value each implies. The set is yours to change, and peer figures carry their filing sources too. One switch puts EBITDA before stock-based compensation for the company and every peer alike.
- **Precedent transactions.** A library of 292 transaction announcements from 2011 to 2025 (271 for cash, 21 for stock or cash and stock), each read from SEC filings: the offer price checked against the announcement filed with the SEC, and the target's revenue and net debt taken from its own filings as they stood before the deal. EBITDA is on the adjusted basis bankers use, before one-off items and stock-based compensation; where the merger proxy states the deal's multiple of last-twelve-months EBITDA (five do, in a form the script can read safely), that multiple is used and quoted. Premiums are over the one-day unaffected share price, as the release or proxy states it (193 deals); premiums over averages or 52-week highs are not used. EBITDA multiples above 35x are marked NM and left out, and EV / Revenue joins the football field when fewer than half the deals have a meaningful EBITDA multiple. A company is offered the deals in its industry group (hospitals, software, media, restaurants, exchanges, asset managers, insurance brokers and so on), then the group's wider family (healthcare services, construction materials, financial services), then its sector; every operating company now draws on its group or family. Deals the method cannot put on its basis are left out and say why in the script (W. R. Grace, whose filed EBITDA keeps untagged one-offs; Arcadium, whose last twelve months span its own merger; and the 16 targets that paid more than a tenth of the deal's enterprise value for businesses inside their last twelve months, whose enterprise value holds the acquired business whole and their EBITDA only the months it was owned, unless the proxy states the deal's own multiple). The table also takes entry, editing, CSV import and export.
- **Football field.** A bar for every method on one axis, each with its figure in a table beneath it. The DCF bar runs across WACC and terminal growth each half a point either side of the base case.
- **Three cases.** Downside, base and upside for every model, from one set of base-case inputs.
- **Excel export.** One workbook with every method. The DCF sheet recalculates when you change the selected case. In operating models, changing a peer quote updates its equity and enterprise values, eligible multiples, quartiles, median and implied share prices. Where comparables lead, the linked headline moves with the median. The LBO return checks use the sponsor cash flows and show N/M when IRR is undefined. Banks, REITs, insurers and the sum-of-the-parts companies each get a workbook of their own in the same order (cover, value, the kind's own sheet, comps, precedents, the kind's lines, financials, notes), with the headline a live formula that recalculates to the app's value, and the page's own notes, rates and deals.
- **Cross-check views.** Deere, General Motors and Caterpillar show a sum of the parts (the industrial business at peers' or the industry's EV/EBITDA, the finance arm at a price to book its own five-year return justifies), and their DCF values the industrial business alone with the finance arm added in the bridge. The 27 regulated utilities show a three-stage dividend discount (growth from the net utility plant, a 3.5% long-run rate, a payout from the five-year median return on equity, stated one-off items out). Neither changes the headline.
- **Undo, everywhere.** Every edit can be undone, and the figures an edit moved are marked until the next one.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dcf.png" alt="The DCF tab: a value per share selected, and its calculation shown as a tape in the sources panel"></td>
    <td width="50%"><img src="docs/screenshots/comps.png" alt="Trading comparables: peers with their multiples, quartiles and the value each implies"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/lbo.png" alt="The LBO tab: sources and uses, the debt package and returns by case"></td>
    <td><img src="docs/screenshots/memo.png" alt="A valuation memo written by Claude, every figure in it traced to the model"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/precedents.png" alt="Precedent transactions with the sample deals loaded"></td>
    <td><img src="docs/screenshots/overview-dark.png" alt="Apple's overview in the dark theme"></td>
  </tr>
</table>

## Where the numbers come from

| What | Source |
|---|---|
| Financial statements | SEC EDGAR `companyfacts` (XBRL), mapped to one statement model in `src/data/mapping/` |
| Share prices | Financial Modeling Prep, when a key is set, falling back to the saved price for a symbol the plan does not serve. Without a key, the closing prices saved with the demo data (Dec 8, 2026, from Yahoo Finance), or a price typed by hand |
| Risk-free rate | US Treasury 10-year par yield; for a company reporting in GBP, EUR, JPY, CAD, AUD or CHF, a dated snapshot of that country's 10-year government yield (Bank of England, ECB, Japan's Ministry of Finance, Bank of Canada, Reserve Bank of Australia; Switzerland from a market quote) |
| Equity risk premium, industry betas, industry EV / EBITDA, default spreads by interest cover | Aswath Damodaran's published data sets, January 2026. A company reporting outside US dollars takes his European, Japanese, Australia/NZ/Canada or global industry tables, and his country risk premium on top of the mature-market premium |
| Precedent transactions | SEC EDGAR full-text search for each announcement press release, and the target's `companyfacts` as filed before the deal (`npm run precedents:capture`) |

Companies tag their filings differently, so the mapping is tested on real data: for the 25 featured companies every balance sheet balances and every cash flow statement sums to the change in cash, on every test run; every other company passes the same checks, among others, before it opens, and where a line is missing or had to be estimated the app says so beside the number.

## AI features

All three run on the server, so the key never reaches the browser, and each is built so that the model's output is checked by code before it is used.

- **Reading a deal from its announcement.** Paste a press release; Claude returns the terms, each figure with the passage it was read from. The app then confirms the passage is in the text and contains the number. A figure that fails is shown struck through and is not added to the table.
- **Reading a company's statements from its annual report.** Upload the report; the app turns it into text page by page, sends Claude the pages that hold the statements (the whole report when it fits), and gets back each line for each year with the row it was read from, copied as printed. Code then finds that row in the report, checks signed figures against the printed row and uses fiscal year columns when the header is identifiable, applies the stated scale, and runs the same checks as for SEC data: the balance sheet balances, the cash flow sums. A figure that fails is struck through on the review screen with its reason and left out of the workspace. The workspace is kept in the browser; the server keeps nothing but a short-lived cache so the same file is not paid for twice.
- **Valuation memos.** Open [Air Products](https://deepvalue-app.vercel.app/company/APD?view=memo) to see why a cash recovery may already be priced into the model. Ten edited GPT-6.3 Astra Low notes sit alongside 490 explicitly labeled model briefs in the December snapshot. All open without a paid inference call. Click a figure in an operating memo for its source. Editing assumptions switches to a local interpretation and enables an optional custom Claude memo on configured servers. [Publication and evidence checks](docs/memos.md) explain how fresh data invalidates saved writing.

The deal reader is evaluated on six real acquisition announcements filed with the SEC (Microsoft and Activision, Broadcom and VMware, Cisco and Splunk, Pfizer and Seagen, ExxonMobil and Pioneer, Chevron and Hess). On `claude-sonnet-5-5` it read 58 of 58 fields correctly and invented none, in 3 to 5 seconds a reading: see [`evals/RESULTS.md`](evals/RESULTS.md) and [`evals/`](evals/README.md). The annual report reader was run on three real reports (a Costco 10-K, Unilever's IFRS report in euros, and the accounts of John Lewis plc, a private company): every figure it returned was found in the report, and 103 of Costco's 106 comparable figures match the SEC's own, the other three being interest income read on a narrower definition; see [`evals/`](evals/README.md#annual-report-reading). Without a key, the deal reader and John Lewis report use saved Claude output. The valuation workspace uses the same evidence-checked memo archive in both modes.

## Run it

```bash
npm install
npm run dev
```

Open http://127.0.0.1:3000. With nothing configured the app runs on its saved data.

### Configuration

Copy `.env.example` to `.env.local`. Every value is optional.

| Variable | What it enables |
|---|---|
| `SEC_CONTACT_EMAIL` | Live statements for any US-listed company. The SEC asks automated clients to identify themselves with a contact address. |
| `FMP_API_KEY` | Share prices and 52-week ranges from Financial Modeling Prep |
| `ANTHROPIC_API_KEY` | The three Claude features |
| `ANTHROPIC_MODEL` | A Claude model other than the default |
| `DEEPVALUE_RESEARCH_AI=on` | Optional paid research proposals with a configured Anthropic provider and explicit request. Leave unset for offline evaluation. |
| `DATA_MODE=demo` | Saved data only, whatever else is set |

## How it is built

Next.js (App Router), React, TypeScript, Tailwind. No database: a company's page is its statements plus the inputs you change, and every result is computed from those on each edit.

```
src/engines/     Pure calculation: DCF, LBO, comparables, precedents, football field.
                 No React, no network, no clock; a test enforces it.
src/data/        SEC EDGAR client, the mapping from XBRL tags to statements, saved company data,
                 and reading uploaded reports (PDF, HTML, Excel, CSV) into text.
src/workspace/   The inputs for one company, undo and redo, and the tables each screen shows.
src/terminal/    Coverage, metrics, filing evidence, scenario attribution, deals and portfolio calculations.
public/excel/    Optional Microsoft Excel task pane and custom functions.
src/export/      The Excel workbook, described as data, with an evaluator for its formulas.
src/ai/          The three Claude features and the checks on their output.
src/components/  The screens.
evals/           The evaluation sets for deal extraction and annual report reading.
```

### How it was built with AI

The app was built with Claude Code, from a written plan, by merging two earlier single-purpose apps (a DCF and an LBO) into one. The plan set the order: capture each engine's output as golden files before touching it, merge the engines onto one statement model, build the SEC data layer, then the screens. Design ran through the Impeccable skill: a recorded direction, then independent review agents (a finish reviewer, a motion reviewer, an accessibility audit) that each returned a disposition of `fix` or `ship`, with every round fixed before moving on. Judgment calls the model made on its own, such as the terminal-value timing above, are recorded with their reasons so they can be overruled.

The Claude features inside the app were treated as untrusted output from the start: each has code that checks it against its source, and the deal reader and memo have evaluation runs on real filings.

### Tests

```bash
npm test
```

The local test suite uses saved data and fixtures. See the [delivery log](docs/terminal/ROADMAP.md) for the tested revision, commands and exceptions. It covers these areas.

- **Golden files** for the DCF and LBO engines, compared for exact equality, so a refactor cannot move a number unnoticed.
- **Invariants**: sources equal uses, debt and cash never go negative, the IRR sets the sponsor's net present value to zero, the equity bridge reconciles to the share price, and the reverse DCF reproduces the market price it started from.
- **The data mapping** against the 25 featured companies.
- **The Excel export**: the tests build all three cases for every saved operating company and check WACC, DCF per share, the cover and sponsor returns against the engines. A separate set of 25 examples also checks the DCF line by line. Each kind's workbook is checked for every saved member: the headline recalculates to the app's with no difference, no error values, and the page's notes and deals are in it.
- **The checks on Claude's output**, with answers that are right, wrong, invented and unsupported.

Other checks: `npm run lint`, `npm run typecheck`, `npm run build`.

## Design

The interface follows a recorded design system, [`DESIGN.md`](DESIGN.md): a banker's pitch-book page made live. Its rules are few. Where a figure comes from is shown by its form, not by colour alone. Every exhibit has a title that states its finding and a source line at its foot. Nothing sits in a card.

## Limits

- US companies that file with the SEC under US GAAP. Saved banks, insurers and REITs open with their own sector methods.
- Comparables use last-twelve-months figures; there are no forward estimates.
- With no market data key, prices are the saved closes of Dec 8, 2026; a company outside the saved set needs its price typed.
- The LBO debt schedule is exported as values because it solves interest and repayment together. The sponsor return checks are formulas.
- Figures from the SEC are not yet checked against a second source; the free price plan does not serve statements.
- A company read from an uploaded report is shown in the report's currency (£, €, or the code where there is no common sign), and so is its Excel export; its comparable companies are US filers, so their own figures and share prices stay in dollars beside it, and the risk-free rate starts from the local ten-year government yield where the app holds one (pounds, euros, yen, Canadian and Australian dollars, francs), while the equity risk premium adds Damodaran's country risk premium for the currency's country (Germany for euros) and the industry beta and multiple come from his regional tables. Which year's column a figure belongs to is Claude's reading, checked only by the statements' own sums. Scanned reports with no text layer, and figures written in the European form (1.234,5), cannot be read. There is no market price for such a company: type one in if it is listed. A private company that states no share count is valued on 1 million notional shares, so a value per share reads as the equity value in millions, unless the analyst enters the count from its cap table. A file over 4 MB is read in the browser, and only the parts the app reads are sent, because a copy hosted on Vercel accepts requests of at most 4.5 MB; an Excel workbook that large cannot be sent that way.
- A deployed copy with a key limits what visitors can spend: 3 report readings and 20 memos or deal readings a day per visitor, and 30 and 200 a day in all (`AI_REPORTS_PER_VISITOR`, `AI_REPORTS_PER_DAY`, `AI_CALLS_PER_VISITOR`, `AI_CALLS_PER_DAY`; `AI_LIMITS=off` turns them off, `AI_LIMITS=on` turns them on locally). The counts live in the server's memory, so they reset when it restarts: set a spend limit on the key in the Anthropic Console as the hard ceiling.

## Licence

MIT. See [`LICENSE`](LICENSE). The site's draft [privacy](src/app/privacy/page.tsx) and [terms](src/app/terms/page.tsx) pages say what it stores and what the figures are not.
