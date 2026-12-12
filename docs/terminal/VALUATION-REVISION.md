# Valuation revision · December 12, 2026

[500-company comparison](../../public/valuation-changes-2026-12-12.csv) · [Desktop stress view](screens/stress-1440.png) · [Phone stress view](screens/stress-360.png)

This review holds the December 8 closing prices fixed. It compares the saved model at `da877e7` (snapshot `fa3e7f9066586816`) with `d3a6c2e690624067` on `codex/terminal-astra`. All 500 companies still open. The report is a model comparison. Price appreciation and investment performance cannot be inferred from the differences.

| Measure | Prior | Revised |
| --- | ---: | ---: |
| Positive headline values | 499 | 492 |
| Above the close | 188 | 180 |
| Positive DCF and EV/EBITDA pairs | 402 | 386 |
| Pairs straddling the close | 140 | 131 |
| Straddling pairs flagged for review | 34 | 31 |
| DCF leads | 322 | 350 |
| Weekly beta labels after close | 115 | 0 |

Of 492 comparable headlines, 296 changed at displayed cents. Of these, 32 changed method, including 30 that moved to DCF. Another 264 moved within the same method. The CSV keeps each model's output separate from the headline. Its input and judgment columns identify review items. They do not allocate the difference to individual causes. Empty fields indicate an unavailable or inapplicable result. Negative raw equity indicates a shortfall after claims.

## Reading the largest differences

- **Air Products.** The previous $326.97 headline came from peers. DCF now leads at $86.33, up from $16.50 on the prior DCF. The [10-K](https://www.sec.gov/Archives/edgar/data/2969/000000296926000050/apd-20260930.htm) and [spending reconciliation](https://investors.airproducts.com/static-files/14cdd6c8-7500-4b30-aa2c-20b1fb547f47#page=13) inform a $4,148.1m opening purchase scenario. Start with $3,250m at the FY27 midpoint, deduct $126.8m of affiliate contributions and add $1,024.9m of external NGHC funding. The two adjustments are held at FY26 levels. Construction fades toward replacement plus growth investment. The 18% adjusted tax rate, absence of incremental uncontracted sales and $2,870m book proxy for minority value remain judgments. Coverage includes $454.4m capitalized interest, without deducting the expense again from operating profit.
- **Peer check.** Excluding IFF leaves LIN, SHW, ECL and PPG. Their 19.6514× median applied to $4,697.1m of adjusted EBITDA, less $13,841.9m of net claims, divided by 222.693409m shares, gives $352.34. Excluding the closest industrial gas peer, Linde, gives 20.0841× and $361.46. This is a sensitivity only. Chemical acquisition statistics use six completions, including five usable multiples at 14.99× median and three premiums at 25.10%. All seven announcements remain accessible, including the terminated Rogers bid.
- **Amazon.** [September 10-Q](https://www.sec.gov/Archives/edgar/data/1018724/000101872426000040/amzn-20260930.htm) share and award dates now match. The editable $247,228m private investment mark assumes 21% federal tax on identified gains. Timing, realizability, discounts and actual basis are uncertain. In the standalone workbook a 1% increase in Alphabet’s price moves the peer valuation from $318.52 to $321.79. [Reproduce the bridge](EXCEL.md).
- **NVIDIA.** The [November earnings release](https://investor.nvidia.com/news/press-release-details/2026/NVIDIA-Announces-Financial-Results-for-Third-Quarter-Fiscal-2027/) was available before the close. October trailing sales equal $215,938m + $293,681m − $147,811m. The December 9 filing is excluded. $65,528m of nonmarketable securities use carrying value as a separate estimate. Weighted shares proxy for missing spot dilution. The [roll-forward](../../scripts/universe/nvidia-interim.ts) applies to the July vintage only.
- **Other issuer changes.** [Supermicro](https://www.sec.gov/Archives/edgar/data/1375365/000137536526000027/smci-20260930.htm) now includes bank loans and preferred claims. [Clorox](https://www.sec.gov/Archives/edgar/data/21076/000002107626000034/clx-20260630.htm) and [Ferguson](https://www.sec.gov/Archives/edgar/data/2011641/000201164126000002/exhibit991pressreleasetran.htm) now run through September, with Ferguson using an unaudited calendar bridge. [United Rentals](https://www.sec.gov/Archives/edgar/data/1067701/000106770126000034/uri-20260930.htm) and [Duke](https://www.sec.gov/Archives/edgar/data/1326160/000132616026000051/duk-20260930.htm) use consolidated net fixed assets. [Airbnb](https://www.sec.gov/Archives/edgar/data/1559720/000155972026000032/abnb-20260930.htm) uses $108m trailing purchases.

## Acceptance checks

- [x] Price-distance and extreme trading multiple checks remain warnings. APTV, FDX, HON, IFF and SPGI retain diagnostic models but are excluded from headline rankings and peer medians because their reporting bases differ. KKR shows a subtotal pending reconciliation of [Global Atlantic](https://www.sec.gov/Archives/edgar/data/1404912/000140491226000030/q326earningsrelease_vf.htm). MRNA and TSLA have no positive supported headline under the selected method.
- [x] 531 weekly and 526 monthly regressions use completed periods. The latest week starts November 30. The December 7 Treasury, January equity premium, December 8 prices and December 9 membership still differ in vintage. Historical index membership, full restatement history and timestamped releases are required for point-in-time use.
- [x] Rebuilt 423 operating DCFs, including diagnostic models, from sales, costs, taxes, discount timing, reinvestment and claims. Maximum error below $0.00000001 per share. All 1,183 available reverse solves repriced within $0.000001. A 100 bp WACC increase moved 56 of 126 above-close DCF leads below the close. PPG moves from $139.03 to $112.35 versus $122.79.
- [x] Checked 420 positive sponsor contributions and balanced sources and uses within $1. Independent annual IRR checks on 419 available results were within 0.42 bp. MRNA has no solved IRR. Gross MOIC agreed within 1e-8. All 380 quoted 25% and 391 quoted 20% prices met their hurdles within 10 bp. No false intersections were found across the 82 displayed range intersections in the audit.
- [x] The 180 modeled minority distributions reduce sweep cash. Default borrowing falls in 70 cases relative to entry-only sizing. The 373 still funded at entry cover cash interest 2× and after-capex interest 1.5×, retain the early repayment reserve and avoid cures throughout the base hold. Of 47 with zero opening funded debt, 30 miss the reserve and 22 need more than $1 of additional cash. A revolver can still draw. Warnings and cure cash flows remain visible. Manually edited borrowing is never resized.
- [x] 19 of 28 REIT peer NAV comparisons changed to use like denominators. Mixed property pools are sensitivities. 13 of 26 banks and 17 of 18 insurers bind at their required-return floor. The rate sensitivity holds the operating return path fixed.
- [x] Node 24, saved data. Lint, typecheck, 4,469 tests passed with 18 skipped, production build and snapshot trace passed. The 15-issuer check covered 36 DCFs, 36 LBOs and 540 debt years. Internal formula checks covered 1,269 operating workbook cases. ExcelJS reopened 12 base exports. Native Excel recalculation remains unverified. Chromium ran 55 terminal checks at seven sizes. Ten company workflows passed on desktop and simulated WebKit phone portrait and landscape. Physical iPhone testing remains outstanding.

## Remaining underwriting decisions

Retain the five-year horizon and editable 2.5% perpetual growth assumption as starting scenarios. Loss years receive no automatic tax refund or assumed carryforward benefit. In 44 large spending divergences the starting path fades from recent purchases to history. Where PP&E is absent, 23 models carry forward final cash flow instead of assuming free growth. Review the 25 negative-to-positive terminal transitions and 19 [affiliate balances](../../src/data/reference/affiliateReview.json) flagged for possible overlap with EBIT. APP and COIN need particular care because their cash flow statements lack a separate purchase line. Industry cycles, project commissioning, tax utilization and credit spreads still require analyst underwriting. Minority payouts proxy annual minority earnings. External data redistribution remains subject to provider rights.

## Reproduce locally

Use Node 24 in the implementation checkout. The independent valuation check permits $1 in aggregate USD values for floating-point arithmetic in millions, $0.0000001 per share on direct calculations and less than half a cent on reverse solves. The original numerical regression fixtures were retained.

```sh
export DATA_MODE=demo
npm run lint
npm run typecheck
npm test
npm run build
node --conditions=react-server --import tsx scripts/check/snapshot.ts
node --conditions=react-server --import tsx scripts/check/valuation.ts
node --conditions=react-server --import tsx scripts/check/financials.ts
npm run start -- --port 3147
# In a second terminal
node scripts/check/terminal.mjs
```
