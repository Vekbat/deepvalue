# Friday market refresh

[View the scheduled job](https://github.com/Vekbat/deepvalue/actions/workflows/refresh.yml) · [Public status](https://deepvalue-app.vercel.app/api/market-status) · [Research archive](memos.md)

**Active mode is read-only.** The Friday job verifies the saved build, checks SEC filings, captures fresh market histories and checks rate availability. It cannot write a branch, merge, spend AI credits or move a production domain. A hold fails the run and leaves the last published data in place. A successful diagnostic means only that its diagnostic checks passed. There is no independent alert service. The public freshness calculation still works if a scheduled run is missed.

## Read the result

The job starts at 18:00 America/New_York on Friday. Delivery can be late. Friday 20:17 and Saturday 09:17 are catch-ups. A single concurrency group and the workflow run and job history prevent a second collection for an active run, a completed success or a non-retryable hold. A retry uses the original Friday and checks the current main revision. Requests have bounded budgets and at most three attempts. A long publisher delay stops the request.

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
| `weekly` | Reserved for trusted schedule events. Collect and report in the current configuration. |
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
- Availability checks for [Bank of England IUDMNPY](https://www.bankofengland.co.uk/statistics/yield-curves), [ECB AAA 10-year spot](https://www.ecb.europa.eu/stats/financial_markets_and_interest_rates/euro_area_yield_curves/html/index.en.html), [Japan MOF JGB 10-year](https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/) and [RBA F2](https://www.rba.gov.au/statistics/tables/) report dates only. The calendar expects two business days of lag for IUDMNPY, one for the ECB and Japan, and a Friday release with two days of lag for Australia. Verify each release against the publisher's own holiday calendar and vintage before use.
- The Canadian benchmark is blocked before collection. See the [CanDeal metadata](https://www.bankofcanada.ca/valet/observations/group/bond_yields_benchmark/json) and [Bank of Canada terms](https://www.bankofcanada.ca/terms/). The [Swiss series](https://tradingeconomics.com/terms.aspx) also needs explicit coverage. Do not substitute a different yield basis.
- The owner confirmed the existing Yahoo Finance scope for closes, history, adjustments, splits, benchmark returns, overseas holdings, shares and FX in the public dataset. Verify [constituent information](https://www.spglobal.com/spdji/en/disclaimers/) and [NYU Stern reference data](https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacaveat.htm) separately.

On a scheduled run or live dry run, `DATA_MODE=demo` selects the saved comparison base. The separate collection setting allows live requests. Market collection validates the benchmark and one five-year chart per company and outside peer. The report distinguishes fresh and saved counts and lists missing symbols. Valuations use regular closes. Returns use adjusted prices at verified period ends. A missing debt figure leaves the unlevered beta unavailable.

The temporary market index records hashes and retrieval times. A partial capture writes only a partial index. These files expire with the runner and supply no release authority. They cover only the market step. A complete frozen candidate also requires membership, accepted filings, rate evidence, dated minority interests, reference data and transaction review. Policy holds suppress the two catch-ups even when a provider also reported a temporary error.

A shared filing counts once by accession and once for each issuer that needs review. One transaction announcement can affect several companies. The job retains every issuer in the queue.

The source allowlist lives in [policy.ts](../scripts/refresh/policy.ts). A variable alone cannot approve an input. Set the repository variable `DEEPVALUE_COLLECT_MARKET` to `false` to stop price requests or `DEEPVALUE_COLLECT_SEC` to `false` to stop filing requests. `DEEPVALUE_COLLECT_TREASURY=false` stops all rate probes. `DEEPVALUE_COLLECT_RATES=false` stops only overseas probes.

## Publication and recovery

1. Keep `REFRESH_PUBLISH=false` and `REFRESH_KILL=true` in the trusted workflow during a hold. Disable the workflow and cancel a running job to stop all checks. Keep the previous release and the job record. Re-enable checks after diagnosing the failure.
2. Before activating automated data changes, verify every required source, close and vintage. Complete the licensed live input path, connect a narrowly scoped release identity and durable receipt store, and prove the real protected promotion path. A production implementation release through ordinary CI is a separate operation. No privileged deployment adapter is installed by this workflow.
3. Require the candidate's exact generated JSON paths and tree, current base and head, passed checks, final merged tree and a protected staged production build. Recheck the lock, policy and alias immediately before any write. A [default GitHub workflow token](https://docs.github.com/en/actions/concepts/security/github_token) can leave bot PR checks awaiting approval. Test the chosen identity without bypassing branch protections.
4. Before promotion record the last-good deployment, commit, snapshot ID and key. Verify the production artifact, then its public alias. From the clean matching checkout and build use `node scripts/check/public.mjs --public`. It verifies the public commit, all members and outside peers, five stale-version responses, selected company and attribution data, archived citations and a downloaded valuation workbook. Use `--receipt` with a new path outside the checkout to retain the result.
5. On interruption, read the existing PR, main SHA, deployment and domain owner before retrying. If the failed build still owns the alias, suspend publication and restore the recorded known-good deployment without rebuilding. If the owner changed, stop and reconcile the newer release. Verify the old commit, key, dates, routes, exports and domain settings again. Reconcile main through a corrective PR before resuming. Never force-push or substitute an earlier date as a normal refresh.

GitHub and Vercel provide the release history. A READY build alone cannot prove which revision the public domain serves. [Vercel deployment checks](https://vercel.com/docs/deployment-checks) and authenticated previews must stay intact.
