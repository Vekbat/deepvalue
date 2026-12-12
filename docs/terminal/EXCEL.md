# DeepValue for Excel

## Standalone models

Open a saved company and choose **Export to Excel**. The workbook opens without an add-in, server, network connection or API key. In operating-company workbooks the Assumptions sheet drives DCF formulas. The LBO schedule and deal exhibits retain the exported case.

On **Comps**, change a blue peer price. The workbook multiplies it by diluted shares, adds net debt and other claims for enterprise value, then calculates EV/revenue, EV/adjusted EBITDA, EV/operating income and P/E. P/E uses equity market value directly. Shares, claims and operating denominators are fixed at export until edited. A price change alone does not re-estimate treasury-stock dilution or minority claims.

The statistical population excludes missing and nonpositive multiple components. Each valuation requires three eligible observations. Statistics show inclusive quartiles, median, mean and count. The valuation bridge applies the resulting multiple, deducts claims for enterprise multiples and divides by positive diluted shares. Negative implied equity stays negative. When a required input disappears, the valuation displays N/M. The method set and headline selection remain those available at export. Regenerate the workbook after adding peers or enabling a previously absent method. The reconciliation block compares each current median result with the saved app output. Quote sources and dates appear below it.

### Replay the Amazon case

1. Export AMZN with the saved peer set. Confirm Alphabet’s original quote in Comps B30 and its 12,578 million shares in G45.
2. Change B30 from 284.55 to 287.3955. At the saved assumptions, equity value rises by $35,790.699 million. Claims of negative $274,210 million give revised enterprise value of $3,340,650.599 million.
3. Divide that enterprise value by $184,971 million EBITDA. F30 moves from 17.86690833× to 18.06040190×. Alphabet remains the median. C15, B3 and Cover B12 move together from $318.52 to $321.79.
4. Check the result independently with `(18.060401895432257 × 185019 − 65711 + 247228) ÷ 10948.342324`. The $247,228m strategic investment estimate uses an illustrative federal tax charge on disclosed gains. Shares include net awards on the September reporting date. The $3.27 difference shown in D57 uses unrounded values.
5. Clear the Alphabet claims cell F45. EV-based multiples become N/M for Alphabet while P/E remains available. Return the workbook to the original inputs before comparing it to the app.

The test suite evaluates saved exports internally, reopens twelve XLSX files with ExcelJS and checks serialized formula text and cached values against the workbook model. This is distinct from desktop Excel recalculation. Check actual host verification in the delivery log.

## Optional Office.js pilot

The desktop add-in lives under `public/excel`. The XML manifest names a local HTTPS origin. It requests document read/write access for inserting formulas, making new snapshot sheets and recalculating cells. Nothing in the app installs the add-in or changes certificate trust.

Use only an approved Excel desktop environment, an existing trusted HTTPS endpoint for localhost on port 3000 and a disposable workbook. A development example with already-provisioned certificates stored outside the repository follows.

```sh
DATA_MODE=demo npm run dev -- --port 3000 --experimental-https \
  --experimental-https-key "$LOCAL_TLS_KEY_PATH" \
  --experimental-https-cert "$LOCAL_TLS_CERT_PATH"
```

Where approved, use [Microsoft’s Mac sideload procedure](https://learn.microsoft.com/en-us/office/dev/add-ins/testing/sideload-an-office-add-in-on-mac) for `public/excel/manifest.xml`. Use the Home ribbon’s Financial metrics command. The Office host and its JavaScript library require connectivity and a suitable Office license. The manifest targets SharedRuntime 1.1, CustomFunctionsRuntime 1.2 and ExcelApi 1.9. Excel for the web is outside this pilot. Existing anti-framing headers remain intact.

```excel
=DV.GET("AAPL","REVENUE","FY2025","LATEST")
=DV.GET("APD","EV_EBITDA","LTM","LATEST")
=DV.GET("MSFT","EBITDA_MARGIN","FY2025","LATEST")
=DV.TABLE("Chemicals","Trading_Comps")
=DV.HISTORY("NVDA","PRICE","2024-01-01","2025-12-31")
```

- GET accepts cell references as well as literal arguments. Monetary results follow the catalog’s currency unit. Percentage fields return fractions. Multiples use turns. Fiscal-year and quarter arguments use unadjusted statements. An LTM margin can use adjusted EBITDA. Review the formula and reporting basis before comparing them.
- TABLE spills a rectangular comparison set, retaining errors for missing observations. HISTORY defaults to #N/A when there is no authorized history. Import a simple USD CSV in the pane with columns `date,ticker,close,adjusted,volume` and ISO dates. Use PRICE for raw closes or ADJUSTED_PRICE for the supplied adjusted series. The shared runtime holds the file only in memory. The result can be frozen, or pinned to the file hash and restored by loading identical bytes. Imported data never reaches the API.
- **Preview and source** shows units, period, evidence and snapshot identifier. An exact snapshot key rejects a changed version. LATEST resolves to the current saved snapshot, whose inputs have mixed dates. Neither provides a historical information cutoff.
- **Insert in empty cell** preserves occupied cells. **Freeze on new sheet** copies the reviewed result, formula as text, version and source into an independent worksheet. A pinned function still needs the service. Use a frozen sheet or the standalone export for offline review.
- **Preview changes** inspects up to 100,000 cells and 500 DV formulas. For direct literal formulas, it shows the current cell, a candidate value or spill dimensions, and source information. For formulas with references or nested expressions, Excel resolves the arguments at recalculation. **Recalculate** applies to DV formula cells in the reviewed selection, worksheet or workbook. A changed selection or formula requires review again. Excel controls asynchronous completion and dependent-cell calculation.

In the shared runtime, matching requests coalesce in memory for 60 seconds. The client batches at most 100 distinct requests per POST, rejects malformed results and clears its cache before refresh. It sends function arguments to the same-origin metrics endpoint. The client does not upload workbook contents or call a paid provider. Use only public identifiers in function arguments.

### Verification

```sh
DATA_MODE=demo npm test -- tests/export
node scripts/verifyExcelPane.mjs http://127.0.0.1:3147
```

The Playwright script expects the development server at the supplied origin. It substitutes an Office host while exercising the real API, browser console, controls and a narrow viewport. Native host installation, ribbon registration, spill behavior and refresh require a separate Excel test.

Implementation references include [custom functions](https://learn.microsoft.com/en-us/office/dev/add-ins/excel/custom-functions-overview), [shared runtime](https://learn.microsoft.com/en-us/office/dev/add-ins/develop/configure-your-add-in-to-use-a-shared-runtime), [JSON metadata](https://learn.microsoft.com/en-us/office/dev/add-ins/excel/custom-functions-json), [manifest extension points](https://learn.microsoft.com/en-us/javascript/api/manifest/extensionpoint), [Excel errors](https://learn.microsoft.com/en-us/office/dev/add-ins/excel/custom-functions-errors) and [Range.calculate](https://learn.microsoft.com/en-us/javascript/api/excel/excel.range).
