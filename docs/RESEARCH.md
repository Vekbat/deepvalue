# Research desk

Check up to four companies in Monitor or enter `Compare APD LIN`. Open Research to see the latest fiscal results for those companies in the same order. With no companies checked, Research starts from the highlighted issuer. Select a period to inspect its inputs. Changing the ticker field updates the shared comparison only when the review succeeds.

For a theme, open the group options, choose **Electronic materials**, review the candidate list and desk tasks, then run the comparison. Select a fiscal period for individual sources and expand the history before interpreting changes. Check each company's fiscal calendar. A cross-sector basket is a research hypothesis, and filings must support any claim about the share of sales attributable to a theme.

The desk reads up to four issuers per request from the same saved snapshot as the monitor. An unknown, repeated or missing symbol, mismatched snapshot, unsupported tool or extra numerical field blocks the proposed scope. The saved data have multiple source dates. They do not support a point-in-time backtest.

The comparison uses unadjusted statement amounts with XBRL tags and links or disclosed derivations. A broken reported reference is suppressed. Year-over-year growth uses the matching prior-year observation at the same frequency and requires positive prior revenue and a 350–380 day interval to accommodate fiscal calendars without annualizing stubs. Margin divides EBITDA by positive revenue. Free cash flow adds signed capex to operating cash flow. LTM monitor multiples use the app's separate adjusted methodology. The frozen workbook includes the version, periods, formulas in words, and source list.

The filing index searches issuer, form, filing date and accession. The text comparison searches pasted excerpts locally and shows matching lines or sentences, distinguishing new and missing language after case and whitespace normalization. Pasted passages stay in component memory and are excluded from provider requests, local storage and exports. Keyword matches can include historical language, risk boilerplate or edited copies. Confirm the speaker, scope, period and economic significance in the source. There is no automatic full-text EDGAR ingestion.

## Optional planning with AI

The keyless workflow is deterministic. The saved AI demonstration uses the project's recorded response to a fictional deal. No paid requests run in the evaluation below. The additional planning route needs both an existing AI provider configuration and explicit server opt-in via `DEEPVALUE_RESEARCH_AI=on`. Keep it disabled on public demos. Its same-origin check and existing allowance are safeguards, not account authentication. Enforce private access and provider spending limits before enabling on a host.

The paid request sends the typed question plus a fixed tool description and example baskets. It never sends pasted filing excerpts or personal notes automatically. AI may propose only tickers, annual or quarterly frequency, supported tasks and a deal industry. The client and server validate the proposal, and the analyst must run it separately. This path produces no free-form numerical claims. The existing company workspace handles AI memos and the existing deal reader handles transaction extraction. No credentials, paid API request or hosted deployment are required for the desk.

## Evidence evaluation

Run on Node 24 with `DATA_MODE=demo`.

```sh
npm test -- tests/ai tests/workspace/memoFacts.test.ts tests/terminal.test.ts
node --import tsx -e 'console.log(require("./evals/evidence.ts").evaluateEvidence())'
```

The deterministic evidence gate scored 48 synthetic decisions. It accepted 14 supported and zero unsupported claims and correctly withheld all 34 unsupported claims. Precision, recall and accuracy on these authored regression cases were 100%. Five of five stated citations on the previously captured AI demonstration matched its source. No new provider charges occurred. The APD fixture independently checks FY2026 margin and free cash flow at full precision against the saved figures and checks missing, stale and non-comparable evidence. The planner tests use mocked provider responses.

These results measure regression behavior only. They do not estimate accuracy on unseen documents. The archived six-deal run in `evals/results/latest.json` records 58/58 fields, 17/17 quoted figures and estimated spend of about $0.03 in aggregate, or about $0.005 per historical success. The archived scores predate these validators and contain no full passage replay. Live performance and future unit cost remain unmeasured.

Deal gates require normalized verbatim text, signed and scaled values, and local field labels. The low-level amount parser accepts an isolated dollar amount for compatibility. The extraction gate requires a label. Conservative checks reject some valid but ambiguous prose. Memo matching checks local financial phrases, periods and scenarios in addition to amounts and units. It does not resolve every coreference, detect every cross-company substitution, or authenticate source documents. Analyst review remains essential.

## DCF attribution

The inspector reads `/api/terminal/attribution` on demand. Its snapshot ID must match, and the route loads only saved USD operating company inputs. It leaves private workspace assumptions untouched. Each dollar effect is a full DCF revaluation with a single driver changed from base, before rounding. Interaction equals the simultaneous change less those isolated changes. The replay of both saved operating drivers must tie the existing engine to $0.0000001 per share or the calculation is withheld. Negative model equity remains visible.

Bear and bull follow existing cost-line and sales assumptions. Optional stress inputs are deltas, including basis points on capex as a share of sales, working capital per change in sales, WACC and terminal growth. Exit multiples use turns, net debt uses USD millions and shares use a relative percentage. These stresses directly change the specified DCF inputs and hold other claims fixed, including captive arm values. The calculation requires valid isolated and combined cases. The separate peer comparison applies EV / EBITDA quartiles to the saved subject. It never adds a second method's values to the DCF.

Run `npm test -- tests/attribution.test.ts` for an independent five-year Qnity DCF reproduction, including mid-year stub treatment, terminal fixed investment, working capital, amortization and the equity bridge. The $0.000000005 per share tolerance accommodates floating-point arithmetic. Additional fixtures cover Air Products peer values and leverage, negative equity for Moderna, specialist abstention for JPMorgan and invalid API inputs.

The full saved replay is reproducible with `DATA_MODE=demo node --conditions=react-server --import tsx scripts/verifyAttribution.ts`. It checked 846 scenarios across 423 operating issuers. All 423 saved DCF values agreed with monitor rounding within $0.0050001 per share and 421 issuers also had an eligible peer range. The largest bridge residual was $2.28 × 10⁻¹³ per share or less.
