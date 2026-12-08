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
