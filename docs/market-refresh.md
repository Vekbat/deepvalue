# Friday market refresh

[View the scheduled job](https://github.com/Vekbat/deepvalue/actions/workflows/refresh.yml) · [Public status](https://deepvalue-app.vercel.app/api/market-status) · [Research archive](memos.md)

**Weekly publication requires the live controls and staging proof below.** GitHub collects live inputs, rebuilds the saved models and rule-based briefs, and opens a data-only pull request after validation. The publisher checks the exact tree, required GitHub and Vercel results and current public release before merging. Production waits for the merged revision's check. A separate job tests the public site and workbook anonymously. No paid AI calls or separate alert service are configured. A hold before merge preserves the previous release. Check the public receipt after a merge, since a post-release failure requires recovery.

## Read the result

The Thursday 11:15 America/New_York [observation job](../.github/workflows/share-observations.yml) records six public share counts before the close. The Friday job starts at 18:00 with catch-ups Friday at 20:17 and Saturday at 09:17. Delivery can be late. A single concurrency group and run history prevent competing publications. Retries use the original Friday and current main revision. If the release is already live, the workflow verifies it again without creating another proposal. A failed collection can retry. Unresolved conditions still stop publication.

The exchange calendar selects the week's last US session and the actual close, including holidays and early closes. The reference cutoff remains Friday 18:00 Eastern. The calendar ends in 2028. Missing calendar coverage stops the job. For example, December 25, 2026 selects December 24 at 13:00 Eastern. January 1, 2027 selects December 31.

Open **Market data dates** on the homepage, in Terminal's sources or in a company. After Saturday noon Eastern the site marks an older close overdue. A future close or an unknown calendar cannot establish freshness. The no-store status response separates the close, rate, membership, beta week, research counts, content ID, Terminal key and deployed revision. Dates can differ. The data do not support historical backtesting.

The market screen and Terminal publish the derived DCF and specialist model prices at 12 significant digits before computing the displayed gaps. This removes platform-specific differences in fractional discounting. Quotes, filed numbers, model calculations and workbook formulas keep their original precision. The build audit checks every serialized row and the key with a second implementation of exponentiation. A mismatch stops verification.

## Reproduce a run

Use a clean checkout, Node 24 and the locked packages. Keep output outside the checkout. Use a fresh output path for each attempt.

```sh
export DATA_MODE=demo NEXT_TELEMETRY_DISABLED=1
npm ci
npm run prebuild
npm run memos:check
npm run market:reconcile
npm run market:check -- --mode replay --friday 2026-12-18
npm run market:check -- --mode investigate --friday 2026-12-18 --ticker HCA
```

| Mode | Result |
|---|---|
| `replay` | Rebuild and compare the checked-out saved snapshot, dependencies and exact Terminal bytes. No new observation is implied. |
| `investigate` | Check one member in that same saved snapshot. A partial analysis cannot publish. |
| `dry-run` | Use **Run workflow** on main for a closed Friday. Collect permitted diagnostics and compare the public deployment to the checked revision. Expect a failed run on a hold. |
| `weekly` | Scheduled or dispatched on main for the current closed week. Can publish automatically. A manual repeat on the same snapshot also compares all seven live yields with the release. |
| `rehearsal` | Run the fixed December 18 fixture in temporary directories. A synthetic result is permanently ineligible. |
| `recovery` | Inspect public status and the checked-out release. This mode deliberately holds and never reassigns a domain. |

To run the complete fixture locally, populate the npm cache with `npm ci` and install matching browsers. The full run clones the committed revision, drops the remote, installs offline, stages frozen inputs in fresh processes and runs lint, typecheck, tests, build, model checks, browser flows and Excel downloads. It writes a receipt only after the checks pass.

```sh
./node_modules/.bin/playwright-core install --only-shell chromium webkit
npm run market:rehearse -- --full
npm run market:rehearse
npm test -- tests/refresh/release.test.ts tests/refresh/localDrill.test.ts
```

The full run repeats the collection and construction in a separate clone. It compares frozen hashes, every generated path, the Git tree, both financial reports, the Terminal bytes, dependencies and the manifest. The shorter command checks construction alone. Each run logs its temporary directory and writes a separate receipt.

In the full run, two Next production servers share a loopback proxy that represents the public address. After verifying the staged app, the harness injects an HTTP 503. A new check confirms that the same candidate still owns the address. The proxy restores the running prior build and checks its key, stale requests, public journeys and workbook. See `recovery.json` and the candidate and restored browser receipts in the temporary directory. The separate Git drill exercises rejected trees, interrupted releases and ownership races. Neither exercise moves a Vercel domain or establishes that a hosting credential can perform recovery.

The fixture is pinned to the December 11, 2026 baseline. It changes a filing, a split, an outside peer and rates. Read `rehearsal.json` for coverage losses and valuation changes. The synthetic findings must stay visible even if the test suite passes. The saved financial limitations are scoped to the issuer, period, numbers and sources. Changed evidence requires new reconciliation. Offline CI checks previously verified filing passages by digest. With the corresponding EDGAR cache, `node_modules/.bin/tsx scripts/check/filingEvidence.ts` checks the entire source documents and normalized positions.

## Public source policy

Every refreshed value must support automated collection, analysis and distribution in **public Git history, the website and downloads**. The policy applies before creating branches, PRs or artifacts. Credentials, user uploads and personal assumptions never go into the dataset. No private market-data bundle is used.

- The [SEC submissions and Company Facts services](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) provide issuer identity and filing diagnostics. Only the SEC step receives the contact. It checks one submissions page per distinct issuer, then one Company Facts response per issuer with a new domestic periodic filing. Requests are spaced by at least 200 ms and stop on an exhausted transient failure. The job compares reported assets with the reported total of liabilities and equity for the exact accession, period, form, filing date and USD unit. An exact match between two reported totals is only a preliminary check. Updated statements still require full mapping and reconciliation. The report separates eligible periodic filings, events to investigate and items deferred past the close. Transaction, financing and earnings classifications route the review. An unresolved event withholds only its issuer, except where [Withheld issuers](#withheld-issuers) says the whole release holds.
- [US Treasury](https://home.treasury.gov/policy-issues/treasury-borrowing/interest-rate-statistics/treasury-yield-curve-methodology) supplies the 10-year par rate. An observation date alone cannot establish the vintage available at the cutoff.
- The collectors for [Bank of England IUDMNPY](https://www.bankofengland.co.uk/statistics/yield-curves), [ECB AAA 10-year spot](https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/html/index.en.html), [Japan MOF JGB 10-year](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/) and [RBA F2](https://www.rba.gov.au/statistics/tables/) record dated yields and source evidence. The calendar expects two business days of lag for IUDMNPY, one for the ECB and Japan, and a Friday release with two days of lag for Australia. Verify each release against the publisher's own holiday calendar and vintage before use.
- The Canadian benchmark uses [Statistics Canada table 10-10-0139-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1010013901), with the same table's full download as a fallback for the series service. The [Swiss National Bank](https://www.snb.ch/en/srv/current_interest_exchange_rates) supplies the Swiss Confederation spot rate. Rates are reconstructed from dated observations. A collection timestamp does not establish an original publication time.
- The owner confirmed the existing Yahoo Finance scope for closes, history, adjustments, splits, benchmark returns, overseas holdings, shares and FX in the public dataset. Verify [constituent information](https://www.spglobal.com/spdji/en/disclaimers/) and [NYU Stern reference data](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacaveat.htm) separately.

On a scheduled run or live dry run, `DATA_MODE=demo` selects the saved comparison base. The separate collection setting allows live requests. Market collection validates the benchmark and one five-year chart per company and outside peer. The report distinguishes fresh and saved counts and lists missing symbols. Valuations use regular closes. Returns use adjusted prices at verified period ends. A missing debt figure leaves the unlevered beta unavailable.

The temporary market index records hashes and retrieval times. A partial capture writes only a partial index. These files expire with the runner and supply no release authority. They cover only the market step. A complete frozen candidate also requires membership, accepted filings, rate evidence, dated minority interests, reference data and transaction review.

A new original 8-K listing only Item 2.02 and optional Item 9.01 keeps the last filed statements when that issuer has no periodic report in the window. Its `filed-basis` review note reads “Results announcement only. Retain filed statements until reconciled.” No amount from the release enters the model, and the release is not fetched. A periodic filing in the window, an amendment or another item still requires reconciliation or review. Item codes alone cannot rule out a material disclosure inside an exhibit. In the Dec 8–11 replay this route covers four of the eight releases. The reviewer withheld one of them, Costco’s, because the filed cash predates a $13.314bn special dividend payable. Accession-specific decisions in the archive take precedence.

The queue skips 13F-HR manager holdings, 11-K employee plan accounts and ARS shareholder reports, including amendments, when SEC metadata marks them untagged and the description has no transaction signal. Tagged filings and filings with no XBRL status stay in the queue because Company Facts can supply model inputs across forms. Archived December accessions also stay so that window replays in full. Proxies, DEF 14A included, still go through review for share counts and corporate actions.

A new price date can invalidate every saved memo pin. The [memo check](memos.md) accepts a dated local brief for each issuer whose reviewed evidence no longer matches. It still checks full issuer coverage and every active claim.

A shared filing counts once by accession and once for each issuer that needs review. One transaction announcement can affect several companies. The job retains every issuer in the queue. The collector rechecks eligible routine notices against their original SEC documents. An ambiguous event, unverified change in subsidiary shares, membership change or unexplained loss of coverage stops publication. The Thursday evidence contains the observation time, which is distinct from the issuer’s publication date.

The weekly job uses the source and release checks in [liveMarket.ts](../scripts/refresh/liveMarket.ts), [liveStage.ts](../scripts/refresh/liveStage.ts) and [verifyProposal.ts](../scripts/refresh/verifyProposal.ts). Set any of the repository variables `DEEPVALUE_COLLECT_MARKET`, `DEEPVALUE_COLLECT_SEC`, `DEEPVALUE_COLLECT_TREASURY` or `DEEPVALUE_COLLECT_RATES` to `false` to prevent a full new collection. Diagnostic modes cannot publish.

## Publication and recovery

1. Set the repository variable `DEEPVALUE_STOP=true` to suspend publication, or `DEEPVALUE_PUBLISH=false` for collection only. To stop a run already in progress, disable the workflow and cancel the active run. Check main and the public domain before resuming.
2. For normal operation set `DEEPVALUE_PUBLISH=true` and `DEEPVALUE_STOP=false`. Keep the SEC contact secret scoped to the filings step. Check the collection, publisher and public receipt jobs separately. The publisher uses the run's GitHub token and explicitly dispatches CI on the proposed and merged revisions.
3. Require the candidate's exact generated JSON paths and tree, current base and head, passed checks, final merged tree and a protected staged production build. Recheck the lock, policy and alias immediately before any write. A [default GitHub workflow token](https://docs.github.com/en/actions/concepts/security/github_token) can leave bot PR checks awaiting approval. Test the chosen identity without bypassing branch protections.
4. Before promotion record the last-good deployment, commit, snapshot ID and key. Verify the production artifact, then its public alias. From the clean matching checkout and build use `node scripts/check/public.mjs --public`. It verifies the public commit, all members and outside peers, five stale-version responses, selected company and attribution data, archived citations and a downloaded valuation workbook. Use `--receipt` with a new path outside the checkout to retain the result.
5. On interruption, read the existing PR, main SHA, deployment and domain owner before retrying. If the failed build still owns the alias, suspend publication and restore the recorded known-good deployment without rebuilding. If the owner changed, stop and reconcile the newer release. Verify the old commit, key, dates, routes, exports and domain settings again. Reconcile main through a corrective PR before resuming. Never force-push or substitute an earlier date as a normal refresh.

GitHub and Vercel provide the release history. A READY build alone cannot prove which revision the public domain serves. [Vercel deployment checks](https://vercel.com/docs/deployment-checks) and authenticated previews must stay intact.

### Operator controls and staging proof

Keep `DEEPVALUE_PUBLISH=false` and `DEEPVALUE_STOP=false` for supervised collection until the scheduled Thursday, December 17 share capture and protected bot-merge proof pass. Inspect the December 18 collection and resolve SEC holds before considering unattended publication.

A publisher requires the literal job-start values `DEEPVALUE_PUBLISH=true` and `DEEPVALUE_STOP=false`. Before each remote write and on each wait iteration it checks the [live weekly workflow](https://docs.github.com/en/rest/actions/workflows#get-a-workflow) using Actions read access. Any state other than `active`, a failed state read or a missing job-start value stops publication.

GitHub requires [Variables read](https://docs.github.com/en/rest/actions/variables#get-a-repository-variable) for live repository variable reads. [Workflow permissions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#permissions) do not grant that through Actions or Contents write. On an explicit variable-access denial, the publisher records a diagnostic, retains the job-start value for that control and still checks the other variable. A readable stop, disabled publication, malformed value, missing variable, rate limit, timeout or other API failure blocks the write. No extra credential is required.

**To stop an in-flight run, disable the weekly workflow and cancel the run.** A variable change alone cannot interrupt an existing job when the token cannot read it. Inspect the actual branch, merge and alias state before resuming. GitHub cannot recall an accepted write.

In staging, prove the variable-denial path, a readable stop, a live workflow disable during CI, denial of the workflow-state read and a clean bot-created proposal. Require the newest Actions `check` (app 15368) for the exact head, separate browser and Excel receipts and Vercel app 8329 on that same SHA. Confirm ruleset 29441338 enforces strict checks on main, `github-actions[bot]` can actually merge without bypass, and the merged tree, main checks, deployment, alias and anonymous receipt agree. Local tests cannot establish these permissions or integrations.

The Friday 20:17 and Saturday 09:17 New York catch-ups inspect the earlier scheduled job's successful **Record non-retryable hold** step. Review unresolved filings, changed liability schedules, expired overrides and valuation or coverage holds before a manual retry. A transient feed outage fails collection without that marker.

### Filing and overseas evidence

The seven legacy liability schedules are normalized extracts of the December 11 filings. Their hashes cover the normalized filing text. New schedules use the primary SEC document hash and matching accession, XBRL assets, liabilities, equity and minority interests. The Everest schedule permits at most two million dollars of row-sum rounding on eleven whole-million rows, matching the September difference. The balance-sheet identity remains exact. An absent schedule, changed label, ambiguous note or unknown structure requires review. The NVDA, AMZN, SMCI and APD period guards must advance alongside reviewed mappings.

For the December 11 baseline, `legacy-2026-12-11` identifies dated availability bounds carried from the pre-workflow capture. It is not a GitHub run ID. A Yahoo observation establishes availability by the recorded time only. New counts need a matching pre-close capture, original run ID and `sharesObservedBy`. Reserve `sharesPublished` for a documented publication instant. Investigate changed Thursday and Friday values before accepting a new count.

Use 260 days for semiannual HK and Australian share counts and 220 for MPLX and IMO. The separate 460-day ownership review still applies. Obtain a newer reviewed Imperial Oil filing before the December 2025 stake expires. On holidays use the prior local trading day with closure evidence and same-US-session FX. Half days count as open. See [HKEX 2026](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2025/ce_SEHK_CT_075_2025.pdf), [HKEX 2027](https://www.hkex.com.hk/-/media/HKEX-Market/Services/Circulars-and-Notices/Participant-and-Members-Circulars/SEHK/2026/cc_SEHK_CT_077_2026.pdf) and [ASX Trade](https://www.asx.com.au/markets/market-resources/trading-hours-calendar/cash-market-trading-hours/trading-calendar). Reconfirm provisional 2028 dates with both exchanges before the first 2028 run.

### Withheld issuers

An SEC event the refresh cannot route, and no reviewer has decided, withholds its issuer rather than the release, including an unknown form (`OTHER`, labelled "SEC filing"). There is no limit on how many issuers one week withholds. The step summary and the proposal add an informational anomaly line when at least 20% of members are withheld, or when the count at least doubles and rises by ten or more against the published release; it does not hold the release, but a sudden jump usually means a classifier regression rather than a busy filing week. The issuer keeps the headline the site last published: the close, value per share, method and gap from that release's Terminal row, dated. Its company page, Terminal row and inspector, Memo tab and workbook show those held values with the form, filing date, accession and SEC link of every filing awaiting review. No current value per share, range, implied price, upside or football field appears anywhere for it, in any of the five model families: its comps, precedents, DCF and LBO views, and a specialist's overview, say "withheld pending SEC review" and open the filed statements, an operating overview shows only the notice and filed figures, and its workbook keeps only the cover, inputs, filed statements and notes. Its pinned memo is not used; the Memo tab shows the current model brief, which states no value, no custom memo is offered and the memo API answers 409. A note or summary line cites the first three filings and counts the rest ("and k more"); the notice, inspector and coverage export list each one. Every other issuer publishes normally. The register is [pending-filings.json](../src/data/universe/pending-filings.json), written by the stage and checked by the manifest, the proposal verifier and the reconciliation. The proposal verifier rebuilds the register and every held headline from the published release on its own, and rejects an accession listed both as withheld and as a filed-basis release.

The whole release still holds, as before, for:

- a periodic report that does not reconcile, a periodic amendment or more than one report for an issuer;
- an amended event filing (`/A`), whatever its form, including an unknown form's amendment (`OTHER/A`) and an amended Schedule 13G (`SC 13G/A`). The amendment keeps its form in the review, step summary and proposal;
- HCA, which the public receipt and share image value directly;
- a recorded review that no longer matches its filing, incomplete SEC coverage or a missing December archive event;
- every valuation and coverage hold in `explainChanges`. A withheld issuer's model is still measured and compared each week, so a beta, method, sign, availability or risk change in it holds the release even while its value is not shown.

A withheld issuer stays in the register every week, at the values it was first held at, and its filings are never re-routed by a later week's rules. To clear one, review the filing and append a row to [reviewedEvents.ts](../scripts/refresh/reviewedEvents.ts) with the symbol, accession, disposition, the event digest and the hashes of the filing's own sec.gov documents. A `withhold` or `filed-basis` disposition also needs its note in [transactionNotes.ts](../src/data/universe/transactionNotes.ts), and the note must cover that exact accession: a grouped decision such as News Corp's (NWS and NWSA) lists each accession it covers. A decision whose note does not cover the accession, or disagrees with it on withholding, is rejected and the filing stays pending, with the reason in the step summary. The next run releases the issuer and publishes its current valuation, still subject to every valuation hold. The step summary and the proposal list each withheld issuer, its held value and the exact row that clears each filing, one finding per filing.

An earnings release the review routes to the filed statements (`filed-basis`) is not a hold. The issuer publishes on this week's prices and its last filed 10-Q or 10-K. Its pages, Terminal inspector, coverage export and workbook cover carry a cited note that names the release and the statements in use. Only a 10-Q or 10-K (or an amendment of one) for that issuer, filed on or after the release and saved, clears the note. The register's `releases` list holds these.

The tests and release checks expect holds. Tests that verify a model's own figures read it unheld ([modelData.ts](../tests/helpers/modelData.ts), `loadCompany(..., { holds: false })`), and the reconciliation audits every withheld issuer's model and checks that its published row is exactly the masked one. The browser journeys check a withheld subject's held views and SEC links and run their valuation steps on another subject: Disney and Air Products for each other, the first published peer for JPM, and Visa for Apple's touch editing and saved cases. Briefs must be regenerated with the register (`npm run memos:refresh`, as the stage does), or `memos:check` reports a stale archive.

Withheld issuers stay in other companies' peer sets on their filed figures and current prices. Their own values are not published, but they still inform peer medians.

### Failed public receipt after promotion

The local full rehearsal injects a 503 and restores the already-running prior build behind a loopback proxy. The release tests also exercise a changed owner and an interrupted rollback. The hosted commands below require separate operator authorization and a linked DeepValue Vercel project. They have not been exercised against production by this rehearsal.

1. Save the failed run, receipt or failure output, merge SHA, first parent, failed deployment ID, and last-good receipt with deployment ID, commit, market ID, date and Terminal key. Set `DEEPVALUE_STOP=true` in repository Actions variables, verify it, cancel outstanding publish jobs and pause competing promotions. Keep the stop set through recovery.
2. In the correct Vercel team and project, run `vercel inspect https://deepvalue-app.vercel.app` and `vercel inspect "$LAST_GOOD_DEPLOYMENT_ID"`. Match the alias owner's deployment ID and Git SHA to the failed release and verify the recorded target was previously public and healthy. Check `/api/market-status` anonymously if available. If the alias is already restored, skip the rollback. If it changed to another deployment or ownership is unclear, stop and reconcile. Do not move a newer release.
3. Recheck the alias immediately before the write. While the failed deployment still owns it, run `vercel rollback "$LAST_GOOD_DEPLOYMENT_ID"` followed by `vercel rollback status`. [Instant rollback](https://vercel.com/docs/cli/rollback) reuses the recorded deployment. Do not rebuild or redeploy the old source. On timeout inspect status and ownership again before taking action.
4. Inspect the alias again, then fetch `https://deepvalue-app.vercel.app/api/market-status` without cookies. Match revision, snapshot, date and key to the last-good receipt. From the corresponding clean checkout with the saved manifest, run `node scripts/check/public.mjs --public --receipt "$NEW_RECEIPT_PATH"` using a fresh file. Check the homepage, Terminal, company data, stale-version rejection and downloaded workbook. Record any overdue status separately. Leave publishing suspended if any check fails.
5. Fetch main and verify the failed change is a two-parent merge whose first parent is the reviewed pre-release commit. Create a corrective branch from current main with `git switch -c "revert/weekly-$SESSION" origin/main`, then run `git revert -m 1 "$FAILED_MERGE_SHA"`. Inspect the diff for intervening changes, resolve conflicts through review and open a corrective PR to main. Require normal checks and review. Never reset main or force-push. After the corrective merge, verify its exact production build and promote it under the normal release authorization. Rollback can pause automatic domain assignment. Reconfirm the public alias and a new anonymous receipt before restoring the previous controls.
