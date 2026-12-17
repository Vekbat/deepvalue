# Valuation memos

The Dec 11, 2026 snapshot had a reviewed memo for each of its 500 companies. One AI model drafted each memo from the company's DeepValue evidence, using the same instructions and figure rules as the in-app memo writer (`src/ai/memo.ts`). A second AI model reviewed each draft against that evidence. Code checked every figure and date against the evidence and flagged comparisons with the quote for attention. The reviewer read each memo's argument against the evidence and corrected what did not hold. The memos explain a valuation question and what to check in the next filing. The review did not include independent verification of the underlying filings or management interviews.

The first set of memos, drafted on Dec 12, 2026 from Dec 8 prices, is kept unchanged as historical research.

## Reading a memo

The Memo tab opens on the **Saved AI memo** while the model on screen produces exactly the evidence the memo was written from. The comparison is the full evidence key: every label and figure, the issuer and, for specialists, the quote and its date. Each figure in the memo links to its source. If a figure cannot be found among the current facts, or a date is unsupported, the tab shows the current model brief instead and never shows a partly struck memo. After an edit, or once a refresh changes the evidence, the tab leads with the **Current model brief**. This brief is calculated locally from the model and the assumptions on screen, and its price date follows the quote. **Cited figures** lists amounts in reading order and keeps the units as written. **Full model evidence** holds the broader model and notes. Both start closed.

Once a refresh changes the evidence, the reviewed memo stays beneath the live brief as dated research, headed **Reviewed memo · Dec 11, 2026 close**, unless a rule below has withdrawn it. A link beside the live brief's title jumps to it. The close is stated before the memo's first figure, and that label stays in view under the company bar for as long as any part of the dated memo is on screen. Every figure in the dated memo is read from the evidence stored with the memo, never from the model on screen: selecting one opens its stored label and value at that close, marked **Stored with a dated memo** in the Sources panel, and **Stored evidence** lists every input and note the memo was written from. Edits do not change it. If any figure or date in it cannot be found in its stored evidence, the dated memo is not shown at all.

### When a dated memo is withdrawn

`memos:refresh` withdraws a dated memo, by rule and without AI, when any of these holds at the latest close (`src/workspace/datedMemo.ts`, tested in `tests/workspace/datedMemo.test.ts`):

| Code | Rule |
|---|---|
| `filing-hold` | The issuer is withheld pending SEC review (`src/data/universe/pending-filings.json`) |
| `new-report` | The issuer's latest 10-Q or 10-K in the statements, including an amendment, is not the one the memo was written on |
| `method` | The headline method changed (DCF, a peer multiple or withheld for an operating company; the method's name for a specialist) |
| `price-move` | The share price moved more than 10% from the memo's close. Exactly 10% is not a move |
| `headline-move` | The headline value per share moved more than 10%. Exactly 10% is not a move |
| `headline-availability` | A value per share was withheld that the memo stated, or the reverse |
| `price-crossed-headline` | The price reached or crossed the headline value, from either side |
| `price-crossed-range` | The price moved below, into or above the peers' interquartile range on the headline multiple (operating) or the modeled range (specialist), bounds counted inside |
| `transaction-note` | A cited transaction note was added, revised or removed |
| `age` | 13 weeks (91 days) have passed between the memo's close and the latest close |

The memo's own amounts (close, price, headline and range) are read from its stored evidence, to the cent, so a boundary compares exactly as written. The current amounts are the model's, unrounded. The latest close, not the calendar date, measures age, so the result depends only on the data. A withdrawn memo is not shown. The live brief says, in words only, that the reviewed memo from that close has been withdrawn since the close a rule first fired, until a new memo is reviewed, and why.

Withdrawal is one-way. `memos:refresh` reads the index as last published and carries a withdrawal forward, with every reason it has had and the close it was first made at, for as long as the pin belongs to the same reviewed memo (both digests). A later week that passes every rule, such as a hold that has cleared or a price that has come back, does not restore it. Only a new reviewed memo, with new digests, starts afresh. A withdrawal the published index records but that cannot be read stops the run. The reasons on the page are in the past tense so that a carried one stays true. A held issuer keeps its existing page: no reviewed memo, dated or not, no refresh notice and no value per share beyond the held one. The memo API still refuses it.

**Reviewed research** opens the separate historical view at `/research/<ticker>`. The original model used Dec 8, 2026 prices. The drafts were saved on Dec 12, 2026. Follow an amount in the headline, text or cited figures to its original fact, including the formula or filing link where supplied. Later quotes, filings and edits cannot change this evidence. The company link requires the original ticker and SEC issuer identifier to agree.

After an edit, an operating company can also use a custom AI memo if a provider is configured. Only requesting the memo sends the displayed evidence to that provider. **Compare model inputs** retains the original and current figures side by side if the custom memo goes stale.

## Current memos

`src/ai/saved/memos-2026-12-11.json` holds the reviewed drafts for that snapshot. Each record has its evidence key (`evidence`), the SHA-256 digest of that key (`digest`), the drafting and review attribution, and a review digest over the issuer, evidence digest, date, attribution and exact text. `src/data/briefs.json` pins matching drafts by `digest` and `reviewDigest`. The company page reads the file from disk and serves an issuer's memo only if the evidence matches its digest and the pin and review digest verify. The browser then compares the evidence key with the open model before showing it. The public page labels both the writer and the reviewer as AI.

A refresh can leave all, some or none of the drafts pinned. Even a new price date changes the evidence key. For each changed issuer, `memos:refresh` stores a dated local brief and any applicable `reviewReasons`, the queue against the Dec 8 research. The reviewed draft stays in its archive. The local brief keeps a `dated` pin to it: the draft's evidence `digest`, its `reviewDigest`, the close it was written on (`asOf`) and, when a rule withdrew it, the `stale` reason codes and the later close it was first withdrawn at (`withdrawn`), always together. A withdrawn memo whose codes are empty or not all known rules, or whose `withdrawn` close is missing or not after `asOf`, is hidden without a notice. The company page serves a dated memo only if that pin, the evidence digest and the review digest verify and every figure and date in the memo is found in its stored evidence.

`src/data/memo-basis-2026-12-11.json` records, for each reviewed memo, what its stored evidence does not say: the headline's method and peer multiple, the latest 10-Q or 10-K in the statements it was written on and the transaction note in force. `memos:check -- --basis` wrote it once, while every memo was pinned on exactly its evidence. Every later run checks each pinned memo's basis and the price, headline and range in its stored evidence against the model, to the cent. Once a memo is dated, nothing can recompute its basis, so `src/workspace/memoBasis.ts` fixes the file by its SHA-256 checksum, as the Dec 8 archive is fixed. A new memo set needs its own basis file, written while that set is pinned.

## Publication and refresh

1. Run `DATA_MODE=demo npm run memos:check` with Node 24. It validates the historical archive independently, reconstructs the active models, checks the evidence and verifies the checked-in publication index. It makes no AI calls. Missing active quotes or sources, invalid evidence, unsupported figures or dates and altered history fail the check.
2. Use `npm run --silent memos:check -- --evidence` for JSON lines with quote context, facts and evidence digests. A hash detects changes without authenticating who performed a review.
3. Run `npm run memos:refresh` in the candidate checkout to rebuild only `src/data/briefs.json`. A memo reviewed on exactly the current evidence is referenced by digest. Changed evidence invalidates the match, so the record contains a dated local brief instead. A new issuer, changed filing list, method or change to the model's interpretation after removing numeric amounts adds `reviewReasons` to the affected record. The command also prints the queue. It never orders a review. The Memo tab shows a reviewed memo as current only while it matches. Otherwise it leads with the recalculated brief and keeps the reviewed memo beneath it as dated research, unless a rule withdrew it.
4. Run `npm run --silent memos:stale` for the memo-rewrite lane. After the same checks as `memos:check`, it prints JSON: the memo set, its close, the tickers whose reviewed memo stays as dated research (`dated`) and, for each withdrawn memo (`stale`), the close it was first withdrawn at (`since`) and its reasons as `{ code, detail }`: this week's with the figures on both sides in `detail`, and any carried from an earlier week named as carried. It makes no AI calls and orders no review.
5. Run `npm run memos:check -- --require-reviewed` **only for a fully reviewed baseline**. A subsequent quote-only roll should fail that stricter condition. The normal gate still requires every historical review and every active claim to verify. The numeric check uses formatted values and nearby metric, period and scenario language. It cannot prove causal claims or distinguish every repeated number. Inspect the linked evidence and model caveats.

## Immutable Dec 8 evidence

The source was a clean export of `2230f1852b6036d540b102beb481a23ec5463733` using saved demo data. The archive retains 500 reviewed drafts in `src/ai/saved/analyst.json` and 27,782 facts and notes with 5,780 citation links in `src/ai/saved/research-2026-12-08.jsonl`. Each line preserves the original fact order, source details, quote date, issuer, method and review reference. Specialist records append the formatted quote for the citation reader. The original digest uses the specialist price and date in the subject key. Operating records include the dated price directly in the fact list.

The server checks the archive checksum, issuer index, evidence digest, exact text and attribution digest and the ordered citation links. It serves one verified note with generic AI labels. If verification fails, the page reports that the research is unavailable. Keep this version immutable when adding future reviews. A new review needs separate versioned evidence, its draft and independent verification.

## Browser verification

With a local demo running on port 3147, run `node scripts/check/memos.mjs`. Set `PORT` for another local port and `MEMO_SHOTS` to a folder to keep a screenshot of each tab checked. The check uses Chrome and Playwright WebKit, blocks AI generation and checks the current model and its two evidence controls, opens the historical note, follows a citation back to its original label and value and returns to the current brief. WebKit checks simulate mobile devices.

On a refreshed snapshot, the check adds a dated memo at 1366×900 in Chrome and at 390×844 and 844×390 in WebKit, and a withdrawn one at 1366×900 and 390×844. For a dated memo it checks that the close comes before the first figure and is still in view, uncovered, deep in the memo's last section, that every figure opens its stored fact at that close, marked as stored with the memo rather than entered by the analyst, and none opens the live model, that the jump link and the stored evidence work and, in Chrome, that keyboard focus passes through the live brief and its evidence before the dated memo. For a withdrawn memo it checks the notice and that no dated memo is shown. On the committed snapshot every memo is pinned, so these journeys do not run.
