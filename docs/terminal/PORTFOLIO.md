# Local portfolio studies

Open **Portfolio** in the terminal. An empty tab previews one share each of Air Products, Linde and PPG. At the December 8, 2026 saved closes, the example totals $950.74. Select **Try one share** to add the positions. The first summary reports concentration and the share of value flagged for review or lacking an estimate. Remove the sample positions before loading overlapping tickers. No brokerage connection or trade submission exists.

## Position file

Use a UTF-8 CSV with one row per ticker. The following quantities are illustrative.

```csv
ticker,shares
APD,1
LIN,1
PPG,1
```

The saved universe supplies USD closes. Add a ticker with a positive quantity or select it in the table to edit that quantity. CSV imports validate all rows before appending. Unsupported tickers, duplicate positions, nonpositive quantities and missing quotes block the import. A missing price after an update blocks portfolio totals and weights. This long-only study excludes cash and financing.

The portfolio uses separate browser session storage and stays outside shareable screen URLs. A browser that restores a session can restore its positions. The CSV download writes a plaintext local file. Neither storage method is an encrypted vault. Use public sample positions during interviews and avoid private data on shared devices.

## Exposure and simulations

- Market value is shares × close. Market weights sum to one, apart from floating-point rounding. HHI is the sum of squared percentage weights, reaching 10,000 for a single holding.
- Sector follows saved membership and the country code uses the SEC business address. Geographic sales exposure requires separate segment disclosures.
- The model gap compares each saved headline per share to the saved close. The aggregate gap divides the sum of model-minus-market dollars by market dollars among covered names only. Review-flagged names stay in the total with a separate exposure disclosure. Check the company and its review flag before relying on a model estimate.
- The price shock holds quantities fixed. Rebalancing independently uses original closes and allows fractional shares. Set equal weights or target one issuer and redistribute remaining weight pro rata. One-way turnover equals half the sum of absolute dollar changes divided by total market value. The calculation assumes full reinvestment and excludes transaction costs and taxes.

## Daily USD history

Use a privately authorized, split- and dividend-adjusted daily history. Supply the exact five columns below. Raw close and volume may be empty. Include a benchmark ticker if a comparison is desired.

```csv
date,ticker,close,adjusted,volume
```

The file remains in memory. Select the initial date, optionally choose a benchmark and supply initial weights totaling 100%, or explicitly use the equal-weight assumption. The weights begin at that close and drift thereafter. Current positions supply identifiers only. This avoids applying present-day market weights to a historical period. It remains a hypothetical study with selection and survivorship risk.

For each holding, divide each adjusted price by its initial adjusted price. Sum these relative values times initial portfolio weights to calculate portfolio wealth. Contribution is initial weight × holding return. Compare the portfolio return against the benchmark over identical dates. Maximum drawdown uses the lowest ratio of wealth to its running peak less one. The correlation matrix uses Pearson correlations of aligned simple returns and withholds flat or undersized series.

The annualized volatility estimate multiplies the sample standard deviation of daily portfolio returns by √252. The 252-session year is an assumption. Weekend observations, calendar gaps longer than four days or fewer than two returns suppress this estimate. All selected instruments must have identical dates from the chosen start. The importer cannot verify the vendor’s adjustment method or detect all exchange holidays or sessions missing across every series.

## Local checks

```sh
DATA_MODE=demo npm test -- tests/holdings.test.ts tests/returns.test.ts
```

The synthetic two-name return fixture starts 60% in A and 40% in B. A moves from 100 to 120 to 90 and B moves from 100 to 90 to 100. Portfolio wealth therefore moves from 100 to 108 to 94. The test checks the −6% total return, drawdown of 94 ÷ 108 − 1, drift, contribution, correlation, benchmark, volatility, missing history and unaligned dates. Synthetic prices are confined to tests.
