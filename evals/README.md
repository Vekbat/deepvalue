# DeepValue evaluations

[Back to DeepValue](../README.md) · [Deal results](RESULTS.md) · [Machine-readable scores](results/latest.json) · [Memo review process](../docs/memos.md)

A number can appear in a filing and still be the wrong number for a model. DeepValue checks **source support** and **interpretation** separately. For example, every figure in the Costco run appeared in the report, yet three interest-income figures used a narrower definition than the SEC comparison.

| Feature | Evidence available |
| --- | --- |
| [Deal extraction](#deal-extraction) | Six announcements with hand-labelled answers, including fields the release leaves blank |
| [Annual report reading](#annual-report-reading) | Three case studies with different currencies, accounting layouts and file formats |
| [Valuation memo](#valuation-memo) | Checks against model facts and a separate review of saved writing |

## Run the offline checks

From the repository root, use Node.js 24. Run `npm ci` first if you have not installed the dependencies.

```sh
DATA_MODE=demo npm test -- tests/ai
DATA_MODE=demo npm run memos:check
```

These commands test [the validation code](../tests/ai/) and verify the saved memo archive without calling a model. The live runs below use a configured Anthropic account and can incur charges.

## Deal extraction

The [December 8, 2026 run](RESULTS.md) scored **58 of 58 fields correct** and **zero invented figures**. The app independently located all 17 returned numbers in their quoted passages. The field count includes names, dates, payment types and correctly omitted values.

**December 22, 2026 comparison.** Before the default model moved from Claude Sonnet 5.5 to Claude Sonnet 5.6, both read the same six announcements with the current code. Their scores were the same: **57 of 58 fields correct**, **zero invented figures**, and 10 of 16 returned figures confirmed in their quoted passages. Both left out the Microsoft–Activision transaction value. The confirmed count is lower than on December 8 because the product check was made stricter on December 11, not because of the model. The six unconfirmed figures match the expected answers, but the check does not accept the wording of their passages, such as "values VMware at approximately $61 billion", so the app leaves them out.

### What counts as a correct answer?

[The six cases](deals.json) use acquisition announcements filed as Form 8-K exhibits. Each has four descriptive fields and up to six numeric fields. Four cases score ten fields each. Microsoft–Activision scores one transaction value in place of separate enterprise and equity values. Pfizer–Seagen omits the equity-value field from scoring. That gives nine fields for each of those two cases.

The [scorer](score.ts) distinguishes a **missed** value (stated but absent from the answer), a **wrong** value (returned incorrectly) and an **invented** value (supplied without support). A widely reported premium still has to appear in the supplied announcement. The reader should also leave a historical revenue field blank when only a forecast appears.

The [product check](../src/ai/dealExtraction.ts) asks a different question. Can it find the quoted passage in the source and the figure in that passage? A figure that fails this check stays out of the deal table.

### Run a live evaluation

Set `ANTHROPIC_API_KEY` and `SEC_CONTACT_EMAIL` in the root `.env.local`. Run the following from the repository root.

```sh
npm run evals
```

The [runner](run.ts) downloads releases from SEC EDGAR into the ignored `evals/.cache/` directory on first use. It calls the model once per selected announcement and rewrites [RESULTS.md](RESULTS.md) and [latest.json](results/latest.json). The run fails if a call fails, any figure is invented or accuracy falls below 90%.

## Annual report reading

The [statement reader](../src/ai/statementExtraction.ts) checks quoted rows and amounts against the source. It then tests accounting identities, including whether the balance sheet balances and the cash flow sections explain the movement in cash. A supported figure can still refer to a different category, and a missing line can escape a numeric check.

The following are recorded readings from December 8, 2026. The counts measure how many returned figures appeared in the reports. They do not measure completeness.

| Report | Years | Figures located | Time and approximate cost per read |
| --- | --- | --- | --- |
| Costco Wholesale · US 10-K, HTML | 2024–26 | 110 of 110 | 34 s · $0.25 |
| Unilever · IFRS, HTML in 77 parts | 2022–24 | 127 of 127 on the first read | 28–33 s · $0.46 |
| John Lewis · UK private accounts, PDF | 2024–25 | 68 of 68 after revision | 21 s · $0.33 |

**December 22, 2026 comparison.** Claude Sonnet 5.5 and 5.6 each read Costco's 10-K for the year ended August 30, 2026. Sonnet 5.5 returned 110 figures, all located, in 32 s for about $0.25. Sonnet 5.6 returned the same 110 with the same values and 14 more in 48 s for about $0.28. The app located 122 of its 124 and left out two lease figures it matched to the wrong column.

**Costco.** Of the 106 figures comparable to SEC XBRL, 103 agreed. Three readings used interest income alone from management’s discussion. The corresponding tag also includes other income.

**Unilever.** Four readings found 127, 123, 109 and 124 figures. The accounts combine borrowings and leases. Early readings omitted debt because splitting it by maturity would have required adding amounts from note 15C. The revised instructions accept the combined line and flag the leases. That choice overstates borrowings alone by about 5%. The cash flow check also accepts a change in cash printed before the currency effect.

**John Lewis.** The first reading returned 54 figures. The revised reader looked in reconciliation notes for depreciation and amortisation and recognised unlabelled subtotals. The second reading returned 68 figures, checked by hand against page 25 and note 2.10. The balance check now adds liabilities and equity when the combined total is absent. This [saved reading](../src/ai/saved/report.json) powers the upload example without a key.

To try another report, set `ANTHROPIC_API_KEY` in `.env.local` and run `npm run report:read -- path/to/report.pdf` from the repository root. This sends report content to the configured provider. The three original reports are outside the repository.

## Valuation memo

[The memo checker](../src/ai/memo.ts) compares figures with the facts supplied to the writer. Unsupported amounts are flagged for the reader. The [archive checks](../docs/memos.md) also detect changes to the saved evidence or reviewed text.

A matching figure cannot establish why a business changed or whether an assumption is reasonable. Read the cited passage and the model caveats. There is no separate scored benchmark for prose quality.
