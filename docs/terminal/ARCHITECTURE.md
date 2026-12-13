# Terminal architecture

The Next.js App Router workspace at `/terminal` sits alongside the market map and company routes. The public snapshot and deterministic models run without new infrastructure. The existing valuation engines remain the authority for calculations. The shared terminal catalog supplies screen fields, filters, the metrics API and Excel lookup metadata. Older model-specific and AI evidence schemas continue to have their own definitions.

## Flow of information

1. The demo provider reads version-controlled company snapshots. Filed amounts retain fiscal end, filing reference, accession and tag where available. The financial model distinguishes reported values, derivations and estimates. `src/terminal/facts.ts` attaches screening fields and joins cash flow history on the statement date. Geographic filters use the business address.
2. `src/terminal/data.ts` assembles the 500-row monitor. It hashes serialized issuer inputs, the exact bytes of sorted financial reference, universe, sector, precedent and external peer JSON files, computed rows, dates, a version marker, the catalog and cash reconciliations with SHA-256. The first 16 hex characters identify this snapshot. Production packages the rows and their key together at build time. Use that packaged key for deployment checks, since a development bundler can round computed values differently. The fingerprint does not version every model implementation, outcome annotation or imported file. Keep the Git revision with the identifier.
3. A process-local promise shares the computed dataset. A failed load clears it for retry. Rebuild the static terminal and restart the service when replacing saved inputs. Loading a detail request recomputes the issuer from the demo provider. The client dynamically imports heavy desks. Next output tracing explicitly includes the company files for the API and the attribution route.
4. The screen filters complete clauses against typed metrics. Display percentages and dollar millions convert from fractions and USD. The parser rejects unrecognized syntax, periods and units. A missing field cannot clear a numeric filter. The review queue keeps issuer warnings visible. The issuer inspector distinguishes adjustments, market inputs, peer tests and filings. The full company page provides detailed statements, assumptions and specialist valuations.
5. The research desk validates a proposal against a finite list of tickers and supported tasks, then asks the analyst to run it. It requests at most four saved company dossiers. The optional AI request requires a configured provider, the feature switch and confirmation. The proposal is never used as a source of numbers. See [evidence tests and limitations](../RESEARCH.md).
6. Personal lists, thresholds, saved views, notes, deal groups, dated comparison rows and scenario versions live in browser storage. Holdings use session storage. Uploaded market data stays in memory within the desk or Office runtime. A shared public screen URL includes filter text, sort settings, columns and the selected ticker. It omits notes and positions. Local storage is readable by someone with the same browser profile. There is no synchronization or server-side alert scheduler.

## Monitor and desk state

- A fresh session selects **Disagree** across all companies and orders rows by market capitalization. The map applies list membership, search, sector, country and numeric filters before counting eligible pairs. The saved close and both estimates must be positive. A match with the close is separate from a crossing. The chart caps distance at ±100% and keeps the exact estimates in the table and inspector.
- `useWorkspace.ts` validates saved preferences and shared screens. A valid public screen previews the requested filters, columns, sort and selection. When a local view exists, it remains saved until the visitor chooses **Keep this view** or opens one of their own named screens. **Restore previous view** returns to that local screen. Removing an active watchlist returns the scope to **All companies**. Named screens referring to the missing list stay disabled until it is recreated. Browser-only stars, lists, cases, alerts and notes stay local. Earlier **Method gaps** screens map to **Disagree**. Unreadable storage disables automatic writes. The table stays mounted while another desk is open so the visitor can return to the same scroll position. Opening a company model saves the comparison order, current row, open metric and table position for Browser Back on that history entry. Only a public screen can accompany a link preview. The return state is checked against the current snapshot and consumed on arrival. It never enters the URL.
- The highlighted row drives the inspector. The ordered checkboxes drive Compare, Charts and Research. The fifth check prompts for replacement. Charts and Research use the highlighted company when nothing is checked. An explicit single-company chart and its overlays stay separate until the visitor chooses **Use as comparison**. If five names are entered in Research, the analyst can replace an existing name or omit one from a new group. Only a successful review changes the comparison. Saved dossiers must match the requested tickers, order and input version.
- The inspector keeps saved estimates separate from a temporary peer omission and DCF stress. Opening another metric or the filings for the same issuer preserves the test. Changing the issuer or snapshot resets it. `terminalRows` adds matched filing references for funds from operations and explanations of specialist models to the page. The versioned data export retains its existing shape.
- Excel from Monitor and Deals freezes the displayed sample, basis and source references. Company workbooks contain editable models. The Inbox compares a user-frozen baseline with the saved snapshot and checks thresholds on load. It distinguishes an absent baseline from no changes since the last freeze.

## Metric contract

- `GET /api/terminal?catalog=1` returns periods, formula descriptions and units. `GET /api/terminal?symbols=APD,LIN&detail=1` returns two saved dossiers. Limits are 500 symbols for rows and four for details. Add `snapshot=<key>` to the symbol query to detect drift with HTTP 409. Unsupported historical cutoffs fail with HTTP 400.
- `POST /api/terminal` accepts at most 64,000 bytes and 1–100 requests. Top-level errors fail the request. Each valid batch preserves item order and reports unavailable values per item. Use the current fingerprint instead of LATEST for an exact pin. A missing snapshot is an error. There is no server archive of historical vintages.
- `/api/terminal/attribution` evaluates saved company inputs and supported stress changes. The interaction term equals the joint movement less the sum of the individual reruns. A separate peer quartile bridge keeps method effects distinct. The reference and reapplication semantics are in [Research](../RESEARCH.md).

```json
{
  "requests": [
    { "ticker": "AAPL", "metric": "REVENUE", "period": "FY2025" },
    { "ticker": "APD", "metric": "EV_EBITDA", "period": "LTM" },
    { "ticker": "MSFT", "metric": "EBITDA_MARGIN", "period": "FY2025" },
    { "group": "Chemicals", "table": "Trading_Comps" }
  ]
}
```

A fiscal request uses unadjusted history. LTM EV/EBITDA uses the saved adjusted comparable basis. Monetary values use USD unless otherwise specified. Formula descriptions and references travel with returned observations. Some screening fields only carry a formula and saved snapshot reference. A terminal screen row alone does not establish filing-level evidence for every derived claim.

## Dates, markets and refresh

The saved snapshot combines the Dec 7 Treasury, Dec 8 quotes and Dec 9 index membership. The last completed beta week starts Nov 30 and the last full month is November. Refresh and model loading check both stock and benchmark periods against the dated close. All 531 weekly and 526 monthly regressions satisfy the cutoff. A partial week removes the observation from the peer pool. A partial month leaves the weekly estimate available. The terminal exposes filing, period-end, retrieval and market dates separately. An information cutoff needs historical membership, security identifiers across ticker changes, complete publication timestamps, restatements and corporate actions before backtesting is appropriate.

The provider interface currently supports saved observations and private daily USD imports. Chart CSV headers are `date,ticker,close,adjusted,volume`. Use ISO dates and one observation per symbol and date. Adjusted closes must be positive. Blank raw closes and volume remain missing. Weekly periods start on Monday UTC. The last supplied row sets the close and volume sums require a value on each supplied row. Missing trading days cannot be detected without an exchange calendar. Indexing starts on a common positive observation. Fiscal labels can align issuers with different year ends.

Charts also accept the extended header `date,ticker,close,adjusted,volume,ev,ltm_ebitda,published,source,event`. Enter same-day EV and consistently defined trailing EBITDA in dollars. All four valuation inputs are required together. Publication must precede the observation because an undated time of release cannot establish same-day availability. Optional events such as earnings display as gold markers and retain dates on aggregation. The single-ticker band view uses inclusive quartiles over 20 supplied consecutive valid period observations, including the selected point. An unusable multiple restarts the window. Percentile rank uses the midpoint of tied sorted indexes divided by 19. This path does not verify a vendor's data or backfill history from current fundamentals. Excel and portfolio imports use the five-column format.

## Interface rules

The dark workspace uses Archivo at 13px with tabular numerals, charcoal #111416, muted text #adb7bc, salmon #ffbe99 for the active decision and mint #8ddac1 for the second method. Text, symbols and point shapes distinguish metrics and review warnings. The company workbench retains the warm paper and claret palette in [DESIGN.md](../../DESIGN.md). Use thin separators and compact control groups. Tables align on the right for values and scroll inside their own viewport. At narrow widths coverage moves to a selector, the inspector gets a back action and desk navigation moves to the bottom.

Use ⌘K, Ctrl+K or slash for the command field, Esc to leave a transient view, arrows to move in the grid, Space to compare and Enter to open. The visible focus outline and chart range input support keyboard inspection. Explain missing sources and invalid input in place. Keep units, date and basis in the chart or accompanying table. Loading states must not display a stale issuer as a new selection. See the [rendered screens](screens/).

## Checking the Terminal

Start the built demo with `DATA_MODE=demo npm run start -- --port 3917`. With Chromium and WebKit installed for the local Playwright version, run these from the checkout.

```sh
PORT=3917 node scripts/check/terminal.mjs
PORT=3917 node scripts/check/terminalFlows.mjs
```

The first script checks seven viewport widths, private chart imports, portfolio returns, keyboard controls and saved cases. The second follows a fresh profile through each desk, checks shared-screen restoration, temporary chart overlays, replacement, error recovery and removal of lists and groups. It reads the downloaded Monitor, Charts, Research and Deals workbooks. It uses desktop Chromium and touch-emulated WebKit at 360 × 760, 390 × 844, 568 × 320 and 844 × 390, with a comparison check at 932 × 430. Inspect the printed capture directories for layout and contrast. Set `TERMINAL_CHECK_DIR` to choose a destination. Browser simulation cannot establish device keyboard, assistive technology or native Excel behavior.

## Workflow research and design decisions

The references below are public product materials. The tradeoffs are design judgments for this implementation. No paid account testing was performed.

| Public reference | Workflow studied | Decision for DeepValue |
| --- | --- | --- |
| [Bloomberg Terminal](https://professional.bloomberg.com/products/bloomberg-terminal/) | Broad market and research navigation | Pair concise commands with visible examples so a first-time analyst can discover actions. |
| [FactSet workstation exhibit](https://investor.factset.com/static-files/8dd3f869-79f4-4b11-a368-389755365586#page=42) | Workstation and linked outputs | Keep a standalone Excel model for recipients who lack the runtime. |
| [S&P Capital IQ Pro training](https://pages.marketintelligence.spglobal.com/Get-Started-with-S-P-Capital-IQ-Pro-EMEA-Session-Register-June-2025.html) | Screening, transactions and Office | Preserve the sample and usable counts at export so selection bias is inspectable. |
| [Koyfin My Views](https://www.koyfin.com/help/my-views/) | Reusable table configurations | Save filters, columns and ordering together to retain analytical context. |
| [Rogo and Microsoft](https://rogo.com/blog/announcing-our-partnership-with-microsoft) | Research within analyst tools | Review the proposed scope before executing a paid workflow. |
| [Hebbia Matrix](https://www.hebbia.com/blog/whats-new-december-disclosure-2026/) | Cell-level document comparison | Put basis and source next to the claim. A citation alone can refer to the wrong metric. |
| [AlphaSense Blacklining](https://help.alpha-sense.com/hc/en-us/articles/41877819090579-Track-Changes-Between-Major-Filings-with-Blacklining) | Filing differences | Separate excerpt changes from a verified change in issuer guidance. |
| [TradingView layouts](https://www.tradingview.com/support/solutions/43000692404-layouts-charts-drawings-indicators-and-their-interaction/) | Synchronized chart context | Keep fiscal series apart from investment returns and display alignment rules. |
| [FinChat rebrand](https://fiscal.ai/blog/fiscal-ai-unveils-new-logo-to-complete-rebrand/) and [Fiscal.ai help](https://fiscal.ai/help/) | Company financial research and AI continuity | Treat these as one product lineage. Offer the underlying reported history beside standardized comparisons. |

## Operating boundaries

On existing hardware the keyless demo adds **$0 in metered API or hosting fees**. No database subscription, brokerage connection or paid feed is required for that path. The optional Excel host needs an appropriate Office license and trusted local HTTPS. A production deployment would incur variable hosting, storage, licensed market history and provider usage. Budget live AI as input and output token charges plus retries per completed workflow. No current provider price or future usage volume is assumed.

SEC filings and issuer announcements are linked as evidence. Saved prices and index membership retain the provenance in the [repository data notes](../../README.md#where-the-numbers-come-from). Verify provider permission for redistribution, derived values, display and Excel use before enabling a public feed. The code license does not grant market data rights. The local file model is adequate for one maintained snapshot. An append-only store of filed documents, a security master and effective-dated normalized facts would be needed for historical as-of queries. No database migrations or third-party cloud resources were provisioned.
