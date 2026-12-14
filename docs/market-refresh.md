# Friday market refresh

[View the scheduled job](https://github.com/Vekbat/deepvalue/actions/workflows/refresh.yml) · [Public status](https://deepvalue-app.vercel.app/api/market-status) · [Research archive](memos.md)

**Weekly publication is enabled.** GitHub collects live inputs, rebuilds the saved models and rule-based briefs, and opens a data-only pull request after validation. The publisher checks the exact tree, required GitHub and Vercel results and current public release before merging. Production waits for the merged revision's check. A separate job tests the public site and workbook anonymously. No paid AI calls or separate alert service are configured. A hold before merge preserves the previous release. Check the public receipt after a merge, since a post-release failure requires recovery.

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

The fixture is pinned to the December 8, 2026 baseline. It changes a filing, a split, an outside peer and rates. Read `rehearsal.json` for coverage losses and valuation changes. The synthetic findings must stay visible even if the test suite passes. The saved financial limitations are scoped to the issuer, period, numbers and sources. Changed evidence requires new reconciliation. Offline CI checks previously verified filing passages by digest. With the corresponding EDGAR cache, `node_modules/.bin/tsx scripts/check/filingEvidence.ts` checks the entire source documents and normalized positions.

## Public source policy

Every refreshed value must support automated collection, analysis and distribution in **public Git history, the website and downloads**. The policy applies before creating branches, PRs or artifacts. Credentials, user uploads and personal assumptions never go into the dataset. No private market-data bundle is used.

- The [SEC submissions and Company Facts services](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) provide issuer identity and filing diagnostics. Only the SEC step receives the contact. It checks one submissions page per distinct issuer, then one Company Facts response per issuer with a new domestic periodic filing. Requests are spaced by at least 200 ms and stop on an exhausted transient failure. The job compares reported assets with the reported total of liabilities and equity for the exact accession, period, form, filing date and USD unit. An exact match between two reported totals is only a preliminary check. Updated statements still require full mapping and reconciliation. The report separates eligible periodic filings, events to investigate and items deferred past the close. Transaction, financing and earnings classifications route the review. Unknown forms and every other unresolved event remain on hold.
- [US Treasury](https://home.treasury.gov/policy-issues/treasury-borrowing/interest-rate-statistics/treasury-yield-curve-methodology) supplies the 10-year par rate. An observation date alone cannot establish the vintage available at the cutoff.
- The collectors for [Bank of England IUDMNPY](https://www.bankofengland.co.uk/statistics/yield-curves), [ECB AAA 10-year spot](https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/html/index.en.html), [Japan MOF JGB 10-year](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/) and [RBA F2](https://www.rba.gov.au/statistics/tables/) record dated yields and source evidence. The calendar expects two business days of lag for IUDMNPY, one for the ECB and Japan, and a Friday release with two days of lag for Australia. Verify each release against the publisher's own holiday calendar and vintage before use.
- The Canadian benchmark uses [Statistics Canada table 10-10-0139-01](https://www150.statcan.gc.ca/t1/tbl1/en/tv.action?pid=1010013901), with the same table's full download as a fallback for the series service. The [Swiss National Bank](https://www.snb.ch/en/srv/current_interest_exchange_rates) supplies the Swiss Confederation spot rate. Rates are reconstructed from dated observations. A collection timestamp does not establish an original publication time.
- The owner confirmed the existing Yahoo Finance scope for closes, history, adjustments, splits, benchmark returns, overseas holdings, shares and FX in the public dataset. Verify [constituent information](https://www.spglobal.com/spdji/en/disclaimers/) and [NYU Stern reference data](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacaveat.htm) separately.

On a scheduled run or live dry run, `DATA_MODE=demo` selects the saved comparison base. The separate collection setting allows live requests. Market collection validates the benchmark and one five-year chart per company and outside peer. The report distinguishes fresh and saved counts and lists missing symbols. Valuations use regular closes. Returns use adjusted prices at verified period ends. A missing debt figure leaves the unlevered beta unavailable.

The temporary market index records hashes and retrieval times. A partial capture writes only a partial index. These files expire with the runner and supply no release authority. They cover only the market step. A complete frozen candidate also requires membership, accepted filings, rate evidence, dated minority interests, reference data and transaction review.

A shared filing counts once by accession and once for each issuer that needs review. One transaction announcement can affect several companies. The job retains every issuer in the queue. The collector rechecks eligible routine notices against their original SEC documents. An ambiguous event, unverified change in subsidiary shares, membership change or unexplained loss of coverage stops publication. The Thursday evidence contains the observation time, which is distinct from the issuer’s publication date.

The weekly job uses the source and release checks in [liveMarket.ts](../scripts/refresh/liveMarket.ts), [liveStage.ts](../scripts/refresh/liveStage.ts) and [verifyProposal.ts](../scripts/refresh/verifyProposal.ts). Set any of the repository variables `DEEPVALUE_COLLECT_MARKET`, `DEEPVALUE_COLLECT_SEC`, `DEEPVALUE_COLLECT_TREASURY` or `DEEPVALUE_COLLECT_RATES` to `false` to prevent a full new collection. Diagnostic modes cannot publish.

## Publication and recovery

1. Set the repository variable `DEEPVALUE_STOP=true` to suspend publication, or `DEEPVALUE_PUBLISH=false` for collection only. To stop a run already in progress, disable the workflow and cancel the active run. Check main and the public domain before resuming.
2. For normal operation set `DEEPVALUE_PUBLISH=true` and `DEEPVALUE_STOP=false`. Keep the SEC contact secret scoped to the filings step. Check the collection, publisher and public receipt jobs separately. The publisher uses the run's GitHub token and explicitly dispatches CI on the proposed and merged revisions.
3. Require the candidate's exact generated JSON paths and tree, current base and head, passed checks, final merged tree and a protected staged production build. Recheck the lock, policy and alias immediately before any write. A [default GitHub workflow token](https://docs.github.com/en/actions/concepts/security/github_token) can leave bot PR checks awaiting approval. Test the chosen identity without bypassing branch protections.
4. Before promotion record the last-good deployment, commit, snapshot ID and key. Verify the production artifact, then its public alias. From the clean matching checkout and build use `node scripts/check/public.mjs --public`. It verifies the public commit, all members and outside peers, five stale-version responses, selected company and attribution data, archived citations and a downloaded valuation workbook. Use `--receipt` with a new path outside the checkout to retain the result.
5. On interruption, read the existing PR, main SHA, deployment and domain owner before retrying. If the failed build still owns the alias, suspend publication and restore the recorded known-good deployment without rebuilding. If the owner changed, stop and reconcile the newer release. Verify the old commit, key, dates, routes, exports and domain settings again. Reconcile main through a corrective PR before resuming. Never force-push or substitute an earlier date as a normal refresh.

GitHub and Vercel provide the release history. A READY build alone cannot prove which revision the public domain serves. [Vercel deployment checks](https://vercel.com/docs/deployment-checks) and authenticated previews must stay intact.
