# Terminal delivery record · December 11, 2026

**December 11 baseline** · Local implementation and release checks on `codex/terminal-astra`. The saved-data workflows are usable. Native add-in validation, live services and full institutional coverage remain open. These local checks preceded the GitHub push and Vercel release. No licensed feed purchase or paid inference.

> The record below is historical. The [December 12 valuation revision](VALUATION-REVISION.md) supersedes its model figures and verification counts.

## Baseline and provenance

- Original checkout at `061676e2b08ef5ff304ef1ac8dd50db901179001` retained its 43 tracked edits and one untracked export test. All 44 matched the preservation revision `9080c64` before the subsequent visual work. The isolated base was `03e4893a174b4cfd2fd31e346246ae0c499d4121` with tree `08ac7f86ccce93dd15184e64bd317c20541798bb`. The GitHub check found main at PR 10 merge `65ed67066f0dcbc936e53453281a4634424746db`. Compared the same 59 changed paths against that merge using patches and blob identifiers. The histories differ. No rebase or reset.
- `84e6297` records the inherited terminal and baseline. Of 4,404 tests across 154 files, 4,384 passed, 18 skipped and two failed. An offer price validated a premium and a 1% peer-price increase left the multiple unchanged.
- `18f67c1` fixes semantic validation and links formula inputs through the workbook. `dfe2d8e` contains the integrated workstation, audits and tests. `ee22bd4` stabilizes snapshot identification across runtimes. This record references the implementation revision so documentation changes can be audited separately.
- The supplied 14-page plan was used for workflow and visual review. All examples use the saved data fingerprint `fa3e7f9066586816` unless labeled as an authored test, imported series or illustrative position. This is a mixed-date snapshot.

## Acceptance checklist

Checks mark the stated local scope. The right column defines the unfinished portion of the wider brief.

| Milestone | Passed locally | Remaining acceptance work |
| --- | --- | --- |
| 1 · Workspace | ✓ Keyboard navigation, responsive coverage grid and inspector, named watchlists, screen layouts, 23 metric fields, exclusion reasons and command parsing. The requested specialty chemicals screen returns PPG. | More free-form queries, arbitrary dashboard arrangements and cross-device named projects. |
| 2 · Correctness | ✓ Three semantic swaps rejected. Independent APD and AMZN bridges, issuer checks, Chemicals medians and outcome links. | Re-fetch the full EDGAR corpus with an authorized contact. Verify the workbook in an approved native runtime. |
| 3 · Company and deals | ✓ Linked company workbench, reported history and adjustments, quarterly and annual comparisons, user-supplied market series, rolling multiples and event labels, 292 outcome records, groups and exports. | Automated licensed series, historical screen percentiles, complete maturity, ownership, insider, segment, guidance and event feeds. Finish sparse deal classifications and financing coverage. |
| 4 · Data and inbox | ✓ Catalog, version pins, stale snapshot errors, cutoff guard, frozen comparisons, local alerts and saved valuation scenarios. | Security master, full historical versions, timestamps and restatements, cross-currency normalization, background filing and earnings notifications. Migrate remaining legacy metric definitions. |
| 5 · Excel | ✓ Linked operating comps, batch metrics, preview, local history, formula insertion, freeze and refresh paths tested with a simulated Office host. | Native manifest, ribbon, spill and refresh checks. No certificate changes or installation. LBO debt schedules remain saved outputs. |
| 6 · Research | ✓ Reviewed tool plans, multi-issuer filing facts, local excerpt comparisons, sourced peer and deal work, saved Claude replay and semantic evaluation. | Whole-corpus retrieval and document redlines, richer industry KPI and guidance extraction, live quality and cost estimates, comprehensive entity disambiguation. |
| 7 · Sectors and portfolio | ✓ Seven thematic baskets, local positions and CSV, exposure, scenarios, rebalancing, dated buy-and-hold studies, benchmark, drawdowns and correlation. | Validated sector operating KPI histories, multi-currency holdings, cash flows and full time-varying transaction accounting. |
| 8 · Audit and release | ✓ Financial checks, production compilation, desktop and phone captures, keyboard and browser checks, documentation. | Physical devices, assistive technology, additional browser engines, load testing and a full accessibility audit. |

## Reconciliation

| Question | Independent result |
| --- | --- |
| Disagreements | 140 of 402 operating issuers with strictly positive close and both valuations. The signs must differ strictly. Includes 34 names flagged for review. The stored monitor estimates are rounded to cents. |
| Air Products | $310.55 close. Applied the full-precision five-peer median to $4,697.1m adjusted LTM EBITDA, deducted $17,457.5667m of claims and divided by 222.693409m diluted shares. 19.2187× implies $326.97. Without LIN, 17.2980× implies $286.46. All five omissions tested. |
| Chemicals | Seven announcements yield 15.15× EV/EBITDA from six observations and 29.05% premium from four. Six completions yield 14.99× from five and 25.10% from three. [Rogers and the six closing sources](DEALS.md#chemicals--announcement-terms) explain the change. |
| Full deal register | 287 completed, five terminated. 286 exact completion dates. Lydall has a reporting date only. Offline checks cover event chronology, links, EV and equity arithmetic. They do not certify live URLs. |
| Statements | [15 annual reconciliations](financials.csv) across AAPL, MSFT, AMZN, NVDA, GOOGL, APD, LIN, PPG, Q, DD, IFF, JPM, MRNA, PLD and MET. Assets and reported claims balance within $1. Thirteen cash movements require FX and two also require discontinued activity. Additional signed lines in [cashBridge.ts](../../src/terminal/cashBridge.ts) are tied to issuer, period and filing. All residuals are within $1, allowing rounding noise. |
| Terminal value and equity | Independently rebuilt WACC weighting, exit and applicable perpetuity values, discount periods and EV-to-equity bridges for 36 cases across 12 operating issuers. WACC tolerance 1e-10, terminal PV $1 and implied value $0.00001 per share. An independent Qnity model also checks projections and individual shocks. |
| Scenario waterfall | 846 scenario bridges for 423 operating names. All 423 base cases round to the monitor and 421 have peer ranges. Largest residual $2.28 × 10⁻¹³ per share or less. The interaction line reconciles independent effects. |
| LBO | 36 sources and uses checks and 540 debt tranche-years. Verified MOIC where defined. Compared 33 defined IRRs against independent bisection. Largest gap 0.415 basis points, inside the solver's 1 bp tolerance. Debt checks allow a relative 1e-9 of uses to absorb floating-point differences. |
| Excel | 423 operating issuers × three cases give 1,269 case checks. ExcelJS reopens 12 base files. Amazon has 188 DCF and 111 Comps formulas. Editing Alphabet from $284.55 to $287.3955 changes the multiple from 17.86690833× to 18.06040190× and the Amazon cover from $299.63609 to $302.94688. [Workbook reproduction](EXCEL.md) covers missing inputs and quartile dependencies. |
| Evidence | [48 authored decisions](../RESEARCH.md#evidence-evaluation) yielded 14 supported claims accepted and 34 correct abstentions, no unsupported acceptance, 100% fixture precision and recall. Five of five archived demonstration citations replayed. No new provider calls. Unseen-document extraction accuracy and cost per live success remain unmeasured. |

## Release checks

Node 24.14.0, Next 16.5.1, saved data. The final test run covered 162 test files. No golden reference was refreshed.

| Check | Outcome |
| --- | --- |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm test` | 4,426 passed, 18 skipped, zero failures |
| `npm run build` | Passed with Turbopack, 23 static pages generated. A worker port error persisted until the old build cache was moved aside intact. The parent lockfile was ignored as it belongs to the original checkout. Both terminal API traces include 501 demo JSON files. |
| `node --conditions=react-server --import tsx scripts/check/snapshot.ts` | Passed. The earlier ID was different between Next and the CLI. Thirty-one derived fields differed by at most 2.38 × 10⁻¹⁶ in relative terms. Hashing input data removed the dependency on runtime rounding. Both API bundles include the reference inputs. |
| `npm run build -- --webpack` | Also passed during development, with a nonfatal warning in the existing PDF import path. |
| `node scripts/check/terminal.mjs` | [56 layout observations](screens/checks.json) across 360, 390, 430, 768, 1280, 1440 and 1920 CSS pixels. No page-width overflow, captured console errors, page exceptions or unexpected HTTP failures. Chromium, reduced motion. Includes a saved stress, local note, freeze and reload, comparison, empty screen, four-clause filter, deals, evidence, band and portfolio workflows. |
| `node scripts/verifyExcelPane.mjs http://127.0.0.1:3147` | Passed against local API with an Office test double. APD $310.55, FY2025 AAPL sales $416,161m and MSFT EBITDA margin 56.0694%. Missing history returned #N/A. Supplied raw and adjusted series and stale-file rejection passed. |

Microsoft Excel on the Mac opened an Amazon test file. Live workbook control required a ChatGPT add-in that was absent. No native cell edit or native recalculation was verified. The DeepValue Office.js pilot was not sideloaded. The internal evaluator, ExcelJS serialization and simulated host tests are separate checks.

## Reproduction

Use a fresh profile and keep provider keys unset. The browser scripts require local Chromium. Set `CHROME_PATH` if needed for the terminal smoke test. Start `DATA_MODE=demo npm run start -- --port 3147` in another terminal after building and before the browser scripts. Both browser checks passed on the local production build.

```sh
export DATA_MODE=demo
npm run lint
npm run typecheck
npm test
npm run build
node --conditions=react-server --import tsx scripts/check/snapshot.ts
node --conditions=react-server --import tsx scripts/check/financials.ts
node --conditions=react-server --import tsx scripts/verifyAttribution.ts
node --import tsx scripts/check/deals.ts
node --import tsx -e 'console.log(require("./evals/evidence.ts").evaluateEvidence())'
node scripts/check/terminal.mjs
node scripts/verifyExcelPane.mjs http://127.0.0.1:3147
```

See [architecture, licensing and operating costs](ARCHITECTURE.md), [portfolio methodology](PORTFOLIO.md), [the demo](DEMO.md), and [desktop](screens/monitor-1440.png) and [phone](screens/monitor-390.png) captures. No credentials or personal portfolio records are required.
