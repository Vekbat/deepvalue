<img src="src/app/icon.png" alt="" width="64" align="right">

# DeepValue Terminal

**When two valuation methods disagree, which assumption explains the gap?** DeepValue is an open-source equity research workstation for exploring that question. Screen 500 companies, trace a number to its filing, change the model and take the formulas into Excel.

**[Open the terminal](https://deepvalue-app.vercel.app/terminal)** · [Browse companies](https://deepvalue-app.vercel.app) · [90-second walkthrough](docs/terminal/DEMO.md) · [Run locally](#run-locally)

[![DeepValue Monitor comparing discounted cash flow and peer estimates against each company’s saved close](docs/terminal/screens/monitor-1440.png)](https://deepvalue-app.vercel.app/terminal)

## Try it with Air Products

On December 8, 2026, Air Products closed at **$310.55**. The saved discounted cash flow model valued a share at **$86.33**. Four peers implied **$352.34**. Start with the gap between those estimates.

1. **Find the disagreement.** A new Terminal opens with 131 of 386 eligible companies on opposite sides of the saved close. Each circle shows a discounted cash flow estimate and each square shows a peer estimate. To return to this view, press <kbd>⌘</kbd> + <kbd>K</kbd> or <kbd>Ctrl</kbd> + <kbd>K</kbd> and enter `Show valuation disagreements`.
2. **Test the peer group.** Search for `APD` and select **Without Linde** in the peer test. Open **Peers** to compare every omission. The peer estimate rises to **$361.46**. One company changes the answer by $9.12 per share, leaving most of the disagreement unexplained.
3. **Investigate spending.** Return to **Overview** and expand **DCF scenario attribution**. Compare the spending path with the [capital budget reconciliation](docs/terminal/VALUATION-REVISION.md). Then read the [Air Products memo](https://deepvalue-app.vercel.app/company/APD?view=memo) and select a figure to see its evidence.

[Review all 500 companies](public/valuation-changes-2026-12-12.csv) · [Phone layout](docs/terminal/screens/monitor-390.png) · [Peer sensitivity on mobile](docs/terminal/screens/peers-390.png)

> **Reading the results**
>
> These are educational model estimates. The December 12 review holds December 8 prices fixed while comparing two model versions. Filings, index membership and market inputs have different observation dates. Changes in model value do not measure investment returns, and the snapshot cannot support a point-in-time backtest.

## Follow a comparison

Enter `Compare ALB CF DD DOW`. Select a dollar amount in [Compare](docs/terminal/screens/compare-390.png) to see the period and calculation. Open Charts or Research to keep the same companies in order. Research shows the latest fiscal results and filing links before you run any optional steps.

In Monitor, choose **Columns** to switch between valuation, growth and margins, debt and coverage, or income and returns. **Excel** freezes the screen with its review notes, sources and dates. Open an individual company to download an editable model. On a phone, use **Screen tools** for columns and exports, and **More** for the other desks.

## What you can investigate

| Question | Where to start |
| --- | --- |
| What would the selected price require? | Compare a discounted cash flow (DCF) valuation with the growth and margin implied by a reverse DCF. Stress the discount rate and terminal assumptions. |
| Which deals belong in the comparison? | In the [deal book](docs/terminal/DEALS.md), compare all 292 announcements with the 287 verified completions. Inspect the five terminations before using the median premium. |
| What could a sponsor pay? | Change leverage, financing costs and exit assumptions in the leveraged buyout (LBO) model. Follow cash through debt repayment to sponsor returns. |
| What changed between filings? | Use [Research](docs/RESEARCH.md) to compare dated disclosures and open the passage behind a claim. |
| Does the workbook respond to a price change? | [Replay the Amazon example](docs/terminal/EXCEL.md#replay-the-amazon-case). Change Alphabet’s quote and follow it through the peer median to the cover sheet. |
| How would a dated portfolio have behaved? | Use [Portfolio](docs/terminal/PORTFOLIO.md) with your own adjusted prices and review its coverage limits. |

<details>
<summary><strong>See the company workspace</strong> · DCF, peers, buyout, memo, transactions and dark mode</summary>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dcf.png" alt="DCF valuation with the calculation behind a selected price"></td>
    <td width="50%"><img src="docs/screenshots/comps.png" alt="Peer multiples, quartiles and implied values"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/lbo.png" alt="Buyout financing and returns by case"></td>
    <td><img src="docs/screenshots/memo.png" alt="Air Products memo with a price linked to its source"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/precedents.png" alt="Precedent transaction sample"></td>
    <td><img src="docs/screenshots/overview-dark.png" alt="Apple overview in dark mode"></td>
  </tr>
</table>

</details>

## Saved coverage

In the current snapshot, all 500 of the index's members open from saved data. Coverage describes which checks passed at capture time.

- Of the 423 operating companies, 243 pass every check, 5 carry a note the app shows, 36 open on a different lens and 139 are marked for review with the driver named (a data check or a model assumption). This group includes 15 fee businesses among the financials.
- The specialist models cover the 26 banks, lenders and brokers and use net asset value for 27 of the 28 REITs. Of these 53, 48 pass every check and 5 are marked for review with the driver named (American Express, Robinhood, Interactive Brokers, Rocket and Welltower). Vivmark Residential (VMRK) is reviewed separately.
- The 18 insurers open with an insurance model. Allstate and Progressive are under review. The five sum-of-the-parts companies are Apollo, Ares, Berkshire Hathaway, Blackstone and KKR. KKR is under review.

## Run locally

From a fresh checkout with **Node.js 24** and npm, start the saved demo. No account, database or API key is required.

```sh
npm ci
DATA_MODE=demo npm run dev -- --port 3147
```

Open [localhost on port 3147](http://127.0.0.1:3147/terminal). The saved company data, workbooks and published memos are available immediately. Notes, lists and scenarios stay in your browser profile. Avoid entering confidential information on a shared device.

<details>
<summary><strong>Configure live data and optional AI features</strong></summary>

Copy [`.env.example`](.env.example) to `.env.local` and set only the variables you need. Keep credentials out of Git. To use live data, remove the `DATA_MODE=demo` override and restart with `npm run dev -- --port 3147`.

| Setting | Effect |
| --- | --- |
| `SEC_CONTACT_EMAIL` | Identifies the client for live SEC EDGAR requests. |
| `FMP_API_KEY` | Enables Financial Modeling Prep quotes and 52-week ranges. Saved quotes remain available where coverage is missing. |
| `DATA_MODE=demo` | Uses saved statements and prices even when live data credentials are present. AI credentials are checked separately. |
| `ANTHROPIC_API_KEY` | Enables paid server-side requests for deal reading, report extraction and custom memos. |
| `ANTHROPIC_MODEL` | Overrides the default model. |
| `DEEPVALUE_RESEARCH_AI=on` | Enables explicitly requested research proposals with a configured provider. |

Production [usage limits](src/ai/allowance.ts) default to three report reads and 20 other calls per visitor per UTC day, with instance totals of 30 and 200. The counters reset on restart. Set a provider spending limit for a hard ceiling. Use `AI_LIMITS=on` to exercise the limits locally.

</details>

## From filing to valuation

DeepValue maps SEC XBRL tags into financial statements, with up to five annual periods, eight quarters and the trailing twelve months. Select a figure to check the filing, period and tag or inspect its calculation. Estimates and missing inputs carry separate labels.

The [December snapshot](docs/terminal/VALUATION-REVISION.md) covers **423 operating companies and 77 specialist issuers**. The model depends on how the business earns money. A review flag points to an input, reporting period or assumption that deserves attention.

| Business | Valuation approach |
| --- | --- |
| Operating companies | DCF, trading multiples, transactions and buyout scenarios share operating assumptions. Some companies lead with peers. |
| Banks, lenders and brokers | Excess returns on tangible book, checked against price to earnings and price to tangible book. |
| Real estate investment trusts | Net asset value using comparable cap rates, or enterprise value to EBITDA for selected property types. |
| Insurers | Excess returns on book equity or peer earnings multiples, with separate life and property-casualty comparisons. |
| Alternative asset managers and Berkshire Hathaway | Sum of the parts. KKR shows a partial result while the investment and insurance balances remain unresolved. |

<details>
<summary><strong>Model assumptions and exceptions</strong></summary>

### Cash flow and capital costs

- **Timing.** The share price date anchors discounting. The model removes the elapsed part of year one. Under mid-year discounting, the perpetuity value uses year N − 0.5 and the exit multiple uses year N.
- **Investment.** The normalised terminal year includes replacement spending, investment for growth and working capital. Replacement spending excludes amortisation of acquired intangibles. Perpetual growth is capped at the lower of 2.5% and the currency’s risk-free rate.
- **Risk.** [Peer betas](scripts/universe/betas.ts) blend weekly and monthly regressions where available. The model removes leverage, adjusts toward one and reapplies a capped target debt weight. Industry estimates cover sparse peer samples. Interest coverage informs the borrowing spread.
- **Equity bridge.** Check cash, investments, minority interests, pension deficits, leases and equity-method stakes before dividing by diluted shares. The [model review](docs/terminal/VALUATION-REVISION.md) documents issuer-specific judgments and adjustments.

### Comparisons and financing

- **Peers.** Multiples use trailing results. Inspect [EBITDA adjustments](src/workspace/adjustments.ts) for restructuring, disposals and impairments. A common switch changes the treatment of stock compensation across the comparison.
- **Transactions.** The sample uses filed announcements and target figures available before the deal. Premiums use the unaffected one-day price where available. EBITDA multiples above 35× are excluded. A revenue multiple can supplement thin samples.
- **Buyouts.** Starting debt faces a 6× EBITDA cap and interest-coverage tests before and after capital spending. Financing fees, minimum cash and the cash sweep affect sponsor proceeds. The workbook retains the exported debt schedule as values and calculates return checks with formulas.
- **Cross-checks.** Regulated utilities have a dividend model. Deere, General Motors and Caterpillar also separate industrial operations from captive finance. These checks sit alongside the headline valuation.

</details>

<details>
<summary><strong>Data sources, refresh and review</strong></summary>

- **Financial statements.** The [mapping rules](src/data/mapping/) translate SEC company facts and use [filing-specific supplements](src/data/mapping/supplements.ts) for missing tags. [Separation rules](src/data/mapping/separations.ts) flag incompatible periods after disposals or spin-offs. A balanced statement can still contain a classification error.
- **Prices and rates.** The saved December 8 closes come from Yahoo Finance. Market inputs include government bond yields and Aswath Damodaran’s January 2026 risk premiums, industry data and credit spreads. The saved US Treasury observation and membership list have different dates.
- **Refresh.** The [weekly workflow](.github/workflows/refresh.yml) checks membership and new filings, updates prices, betas and multiples, and proposes changes for review. It preserves reviewed peer lists and flags hand-collected figures that may be stale. The [capture scripts](scripts/universe/) and [architecture guide](docs/terminal/ARCHITECTURE.md) explain how to identify a snapshot.
- **Missing values.** An issuer can open without a reliable headline. The comparison file names unavailable results. Treat a blank field as unavailable or inapplicable.

</details>

## Report reading and AI checks

**Read a memo without a key.** The December archive contains 500 reviewed memos. Compare the [Air Products spending case](https://deepvalue-app.vercel.app/company/APD?view=memo) with [JPMorgan’s return on equity](https://deepvalue-app.vercel.app/company/JPM?view=memo). Select **Cited figures** to inspect the amounts used. Changing inputs switches to a local interpretation. The [publication guide](docs/memos.md) explains review and invalidation.

**Check an extraction.** The deal and [annual report](https://deepvalue-app.vercel.app/upload) readers look for quoted passages and amounts in the supplied text. Unsupported figures stay out of the model. In the [recorded evaluations](evals/README.md), all 110 Costco figures appeared in the report, but three of the 106 comparable figures used a different definition from the SEC tag.

**Review uploaded accounts.** The reader accepts text-based PDFs, HTML, spreadsheets and CSV files. With live extraction enabled, report content goes to the configured provider. Check year columns, units and currency before using a model. The workspace and export use the report currency, while US peers keep their dollar figures. For an Excel file over 4 MB, save the statement sheets as a smaller workbook or separate CSVs. Scans without text and European number formatting such as `1.234,5` are unsupported. A private company with no share count defaults to one million notional shares. Enter the actual count before interpreting per-share values.

## Development

Use `npm run build` for production. The prebuild step generates the versioned Terminal screen from saved data. Run `node --conditions=react-server --import tsx scripts/check/snapshot.ts` after the build to verify the page, data and deployment traces. With the demo server on port 3917, `node scripts/check/audit.cjs` checks browser edits, downloads and phone interactions. Run `PORT=3917 node scripts/check/terminal.mjs` and `PORT=3917 node scripts/check/terminalFlows.mjs` for [Terminal checks](docs/terminal/ARCHITECTURE.md#checking-the-terminal).


DeepValue began as separate DCF and LBO apps. The original build captured both engines’ outputs as regression fixtures before moving them onto a common statement model. The [original implementation notes](https://github.com/Vekbat/deepvalue/blob/d20085385ea5a53317e0b8e49f1020988fcec681/README.md#what-it-does) preserve the detailed assumptions and design history for that revision.

The app uses Next.js, React, TypeScript and Tailwind. The [calculation engines](src/engines/) run independently of React and network access. The [workspace](src/workspace/) manages shared assumptions, overrides and undo history. The [terminal](src/terminal/) builds screening and research views, and the [export layer](src/export/) generates workbook formulas and cached results.

```sh
npm run lint
npm run typecheck
DATA_MODE=demo npm test
DATA_MODE=demo npm run build
```

The tests compare DCF and LBO results with saved baselines, reconcile statements and financing flows, check reverse DCF against the starting price and compare workbook outputs with the engines. Internal formula checks and native Excel recalculation are separate steps. See the [verification record](docs/terminal/ROADMAP.md) for coverage and exceptions.

[Architecture](docs/terminal/ARCHITECTURE.md) · [Design](DESIGN.md) · [AI evaluations](evals/README.md) · [Excel integration](docs/terminal/EXCEL.md)

## Licence

[MIT](LICENSE) · [Privacy](src/app/privacy/page.tsx) · [Terms](src/app/terms/page.tsx)
