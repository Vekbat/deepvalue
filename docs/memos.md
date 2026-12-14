# Valuation memos

The December 2026 snapshot includes 500 company memos covering 423 operating companies and 77 specialist issuers. One AI model drafted each memo from the company's DeepValue evidence. A second AI model reviewed each draft against that evidence, including whether the valuation method, time period, risks and proposed diligence fit the business. The memos explain a valuation question and what to check in the next filing. The review did not include independent verification of the underlying filings or management interviews.

## Reading a memo

The Memo tab shows a **Current model brief** calculated locally from the model and the assumptions on screen. Its price date follows the quote. Select a figure for its source. **Cited figures** lists amounts in reading order and keeps the units as written. **Full model evidence** holds the broader model and notes. Both start closed. A company without historical research still has a current brief.

**Reviewed research** opens the separate historical view at `/research/<ticker>`. The original model used Dec 8, 2026 prices. The drafts were saved on Dec 12, 2026. Follow an amount in the headline, text or cited figures to its original fact, including the formula or filing link where supplied. Later quotes, filings and edits cannot change this evidence. The company link requires the original ticker and SEC issuer identifier to agree.

After an edit, an operating company can also use a custom AI memo if a provider is configured. Only requesting the memo sends the displayed evidence to that provider. **Compare model inputs** retains the original and current figures side by side if the custom memo goes stale.

## Publication and refresh

1. Run `DATA_MODE=demo npm run memos:check` with Node 24. It validates the historical archive independently, reconstructs the active models, checks the evidence and verifies the checked-in publication index. It makes no AI calls. Missing active quotes or sources, invalid evidence, unsupported figures or dates and altered history fail the check.
2. Use `npm run --silent memos:check -- --evidence` for JSON lines with quote context, facts and evidence digests. A hash detects changes without authenticating who performed a review.
3. Run `npm run memos:refresh` in the candidate checkout to rebuild only `src/data/briefs.json`. A matching review is referenced by digest. Changed evidence invalidates the match, so the record contains a dated local brief instead. A new issuer, changed filing list, method or change to the model's interpretation after removing numeric amounts adds `reviewReasons` to the affected record. The command also prints the queue. It never orders a review. The screen recalculates the current brief even when a review still matches.
4. Run `npm run memos:check -- --require-reviewed` **only for a fully reviewed baseline**. A subsequent quote-only roll should fail that stricter condition. The normal gate still requires every historical review and every active claim to verify. The numeric check uses formatted values and nearby metric, period and scenario language. It cannot prove causal claims or distinguish every repeated number. Inspect the linked evidence and model caveats.

## Immutable Dec 8 evidence

The source was a clean export of `2230f1852b6036d540b102beb481a23ec5463733` using saved demo data. The archive retains 500 reviewed drafts in `src/ai/saved/analyst.json` and 27,782 facts and notes with 5,780 citation links in `src/ai/saved/research-2026-12-08.jsonl`. Each line preserves the original fact order, source details, quote date, issuer, method and review reference. Specialist records append the formatted quote for the citation reader. The original digest uses the specialist price and date in the subject key. Operating records include the dated price directly in the fact list.

The server checks the archive checksum, issuer index, evidence digest, exact text and attribution digest and the ordered citation links. It serves one verified note with generic AI labels. If verification fails, the page reports that the research is unavailable. Keep this version immutable when adding future reviews. A new review needs separate versioned evidence, its draft and independent verification.

## Browser verification

With a local demo running on port 3147, run `node scripts/check/memos.mjs`. Set `PORT` for another local port. The check uses Chrome and Playwright WebKit, blocks AI generation and checks the current model and its two evidence controls, opens the historical note, follows a citation back to its original label and value and returns to the current brief. WebKit checks simulate mobile devices.
