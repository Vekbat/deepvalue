# Evaluations

How the app's Claude features are checked.

## Deal extraction

The Precedents tab can read the terms of a deal out of pasted announcement text. A wrong figure in a table of precedents is worse than a missing one, so the feature is built and judged around one question: does every figure it returns appear in the text?

**The set.** `deals.json` holds six announcements of real acquisitions, each the press release a company filed with the SEC as an exhibit to its Form 8-K. For each, the file records what the text states and what it does not. Expected values were read from the texts by hand.

The texts are companies' press releases. They are fetched from SEC EDGAR the first time an evaluation runs and kept in `evals/.cache/`, which is not committed.

**What is scored.** Ten fields a deal: target, acquirer, announcement date, form of payment, and six figures. Each field is one of:

- **correct**
- **missed**: the text states it and it was not returned
- **wrong**: returned, with the wrong value
- **invented**: returned although the text does not state it

Invented figures are counted on their own, because they are the failure that matters most. Several announcements were chosen for what they leave out: three state no premium, though the premium was widely reported elsewhere; one gives equity value and net debt but not their sum; one gives only a forecast of revenue.

Alongside the score, the run reports how many returned figures the app's own check found in the text. That check runs in the product on every extraction: a figure is kept only if the passage Claude quotes is in the text and contains the number.

**Running it.**

```bash
npm run evals
```

Needs `ANTHROPIC_API_KEY` and `SEC_CONTACT_EMAIL` in `.env.local`. Each run calls the model once per announcement. Results are written to `evals/RESULTS.md` and `evals/results/latest.json`. The run fails if any figure is invented or fewer than 90% of fields are correct.

The scoring itself (`score.ts`) is covered by unit tests that run without a key.

## Valuation memo

The memo is written from a list of facts the app computed, and every figure in it is then looked up in that list (`src/ai/memo.ts`, `checkMemo`). A figure that is not in the facts is flagged to the reader beside the memo. That check is deterministic and unit-tested; there is no separate scored set for the memo's prose.

## Annual report reading

The upload page reads a company's income statement, balance sheet and cash flow statement out of its annual report or accounts. As with deals, every figure Claude returns is kept only if the passage it quotes is in the report and contains the number; the statements' own checks (the balance sheet balances, the cash flow sections add up to the change in cash) then run on what was kept.

**The set.** Three real reports, chosen to differ in what matters to the reader:

| Report | Why it is in the set |
|---|---|
| Costco Wholesale, 10-K for fiscal 2026 (HTML, from SEC EDGAR) | A US filing, so every figure can be compared with the SEC's own XBRL figures |
| Unilever PLC, Annual Report and Accounts 2024 (HTML, filed with the SEC as an exhibit to its 20-F) | IFRS, in euros, 77 parts: too long to send whole, so the parts holding the statements must be picked |
| John Lewis plc, Annual Report and Accounts 2025 (PDF) | A private company: UK format, sterling, no share count, a cash flow statement that starts from cash generated from operations |

**Results, 8 December 2026,** on `claude-sonnet-5-5`, run with `npm run report:read -- <file>`:

| Report | Years | Figures found in the report | Agrees with the SEC | Time | Cost |
|---|---|---|---|---|---|
| Costco 10-K | 2024–2026 | 110 of 110 | 103 of 106 comparable; the 3 others are interest income, which Claude read from the MD&A as interest alone, where the SEC tag includes other income | 34 s | about $0.25 |
| Unilever ARA 2024 | 2022–2024 | 127 of 127 (first reading; 109, 123 and 124 on the three after) | (not filed in XBRL) | 28–33 s | about $0.46 a reading |
| John Lewis plc ARA 2025 | 2024–2025 | 68 of 68, after the change below | (private company) | 21 s | about $0.33 |

**What the run changed.**

- Two of the app's checks were wrong about these layouts, not the readings. Unilever prints the change in cash before the currency effect, so the cash flow check now accepts a change printed either way. John Lewis prints total liabilities and total equity but not their sum, so the balance sheet check now adds them. A year with no balance sheet at all now says so, rather than that a total is missing.
- The first reading of John Lewis found 54 figures and left out depreciation and amortisation and the current asset and liability totals: its cash flow statement leaves depreciation to a reconciliation note, and its current totals are printed without labels. The instructions now name that case and the case of borrowings printed together with leases. The second reading found 68, and those figures were checked by hand against page 25 and note 2.10.
- Unilever's balance sheet prints borrowings and leases together as financial liabilities, and the first reading left debt out. Two more full readings (123 and 109 figures, all found in the report) still left it out, though its note 15C was in the text: the note splits debt by instrument, so a current or non-current figure would have meant adding two printed numbers, which the instructions forbid. Two changes followed: a line for total borrowings printed as one figure (which the app already took from SEC filings), and a plain instruction to record the combined lines when no single borrowings figure is printed. Sent the balance sheet and note 15C alone (59,000 characters), Claude then recorded the combined financial liabilities as debt (€6,987m current and €25,066m non-current), both found on the balance sheet page, and said that they include about €1.5bn of leases; it did not use the €30,567m excluding leases that the net debt reconciliation prints, so debt is overstated by about 5%. A fourth full reading with these instructions found 124 of 124 figures and left no line out: debt is the combined financial liabilities, with Claude's note saying they include leases. The same report was then uploaded through the page itself, read in about 40 seconds, and opened into a workspace in euros. The run also showed that readings vary: the second full reading dropped the unlabelled current totals and D&A printed together with impairment, and the instructions now name both cases; the third found them again.

The John Lewis reading is the one a copy of the app with no API key shows on the upload page (`src/ai/saved/report.json`), saved as Claude returned it. The reports themselves are not committed.
