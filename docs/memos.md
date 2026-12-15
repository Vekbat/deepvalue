# Valuation memos

The Dec 11, 2026 snapshot had a reviewed memo for each of its 500 companies. One AI model drafted each memo from the company's DeepValue evidence, using the same instructions and figure rules as the in-app memo writer (`src/ai/memo.ts`). A second AI model reviewed each draft against that evidence. Code checked every figure and date against the evidence and flagged comparisons with the quote for attention. The reviewer read each memo's argument against the evidence and corrected what did not hold. The memos explain a valuation question and what to check in the next filing. The review did not include independent verification of the underlying filings or management interviews.

The first set of memos, drafted on Dec 12, 2026 from Dec 8 prices, is kept unchanged as historical research.

## Reading a memo

The Memo tab opens on the **Saved AI memo** while the model on screen produces exactly the evidence the memo was written from. The comparison is the full evidence key: every label and figure, the issuer and, for specialists, the quote and its date. Each figure in the memo links to its source. If a figure cannot be found among the current facts, or a date is unsupported, the tab shows the current model brief instead and never shows a partly struck memo. After an edit, or once a refresh changes the evidence, the tab shows the **Current model brief**. This brief is calculated locally from the model and the assumptions on screen, and its price date follows the quote. **Cited figures** lists amounts in reading order and keeps the units as written. **Full model evidence** holds the broader model and notes. Both start closed.

**Reviewed research** opens the separate historical view at `/research/<ticker>`. The original model used Dec 8, 2026 prices. The drafts were saved on Dec 12, 2026. Follow an amount in the headline, text or cited figures to its original fact, including the formula or filing link where supplied. Later quotes, filings and edits cannot change this evidence. The company link requires the original ticker and SEC issuer identifier to agree.

After an edit, an operating company can also use a custom AI memo if a provider is configured. Only requesting the memo sends the displayed evidence to that provider. **Compare model inputs** retains the original and current figures side by side if the custom memo goes stale.

## Current memos

`src/ai/saved/memos-2026-12-11.json` holds the reviewed drafts for that snapshot. Each record has its evidence key (`evidence`), the SHA-256 digest of that key (`digest`), the drafting and review attribution, and a review digest over the issuer, evidence digest, date, attribution and exact text. `src/data/briefs.json` pins matching drafts by `digest` and `reviewDigest`. The company page reads the file from disk and serves an issuer's memo only if the evidence matches its digest and the pin and review digest verify. The browser then compares the evidence key with the open model before showing it. The public page labels both the writer and the reviewer as AI.

A refresh can leave all, some or none of the drafts pinned. Even a new price date changes the evidence key. For each changed issuer, `memos:refresh` stores a dated local brief and any applicable `reviewReasons`. The reviewed draft stays in its archive. The Memo tab shows the current model brief until a review matches the new evidence.

## Publication and refresh

1. Run `DATA_MODE=demo npm run memos:check` with Node 24. It validates the historical archive independently, reconstructs the active models, checks the evidence and verifies the checked-in publication index. It makes no AI calls. Missing active quotes or sources, invalid evidence, unsupported figures or dates and altered history fail the check.
2. Use `npm run --silent memos:check -- --evidence` for JSON lines with quote context, facts and evidence digests. A hash detects changes without authenticating who performed a review.
3. Run `npm run memos:refresh` in the candidate checkout to rebuild only `src/data/briefs.json`. A memo reviewed on exactly the current evidence is referenced by digest. Changed evidence invalidates the match, so the record contains a dated local brief instead. A new issuer, changed filing list, method or change to the model's interpretation after removing numeric amounts adds `reviewReasons` to the affected record. The command also prints the queue. It never orders a review. The Memo tab shows a reviewed memo only while it matches and otherwise recalculates the current brief.
4. Run `npm run memos:check -- --require-reviewed` **only for a fully reviewed baseline**. A subsequent quote-only roll should fail that stricter condition. The normal gate still requires every historical review and every active claim to verify. The numeric check uses formatted values and nearby metric, period and scenario language. It cannot prove causal claims or distinguish every repeated number. Inspect the linked evidence and model caveats.

## Immutable Dec 8 evidence

The source was a clean export of `2230f1852b6036d540b102beb481a23ec5463733` using saved demo data. The archive retains 500 reviewed drafts in `src/ai/saved/analyst.json` and 27,782 facts and notes with 5,780 citation links in `src/ai/saved/research-2026-12-08.jsonl`. Each line preserves the original fact order, source details, quote date, issuer, method and review reference. Specialist records append the formatted quote for the citation reader. The original digest uses the specialist price and date in the subject key. Operating records include the dated price directly in the fact list.

The server checks the archive checksum, issuer index, evidence digest, exact text and attribution digest and the ordered citation links. It serves one verified note with generic AI labels. If verification fails, the page reports that the research is unavailable. Keep this version immutable when adding future reviews. A new review needs separate versioned evidence, its draft and independent verification.

## Browser verification

With a local demo running on port 3147, run `node scripts/check/memos.mjs`. Set `PORT` for another local port. The check uses Chrome and Playwright WebKit, blocks AI generation and checks the current model and its two evidence controls, opens the historical note, follows a citation back to its original label and value and returns to the current brief. WebKit checks simulate mobile devices.
