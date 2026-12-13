# Valuation memos

The December 2026 snapshot includes 500 company memos covering 423 operating companies and 77 specialist issuers. One AI model drafted each memo from the company's DeepValue evidence. A second AI model reviewed each draft against that evidence, including whether the valuation method, time period, risks and proposed diligence fit the business. The memos explain a valuation question and what to check in the next filing. The review did not include independent verification of the underlying filings or management interviews.

## Reading a memo

The opening thesis is followed by four sections. A memo should explain which assumption drives value, how a plausible alternative changes the conclusion, which valuation methods share weaknesses and what to reconcile in the next filing. Where reporting periods conflict, the memo should explain what would make the valuation usable. It should never fill the gap with a fabricated result.

Select a figure in the prose to see its source. **Cited figures** lists amounts in reading order and keeps the units as written. It skips unsupported figures and collapses repeated references to the same amount from the same fact. Distinct periods, different metrics and both ends of a cited range remain separate. **Full model evidence** holds the broader model and its notes. Both start closed. If a custom memo goes stale, **Compare model inputs** retains the original and current values side by side. Warnings stay in the reading view.

## Publication and refresh

1. Run `npm run memos:check` with Node 24. The check reconstructs the starting models from public demo data, checks the schema, verifies numeric references and compares the resulting archive with the checked-in file. This step does not call a model.
2. Use `npm run --silent memos:check -- --evidence` to produce JSON lines for editorial review. Each row includes the quote, facts and a SHA-256 evidence digest. Preserve the original digest with the memo, author model, review model and date in `src/ai/saved/analyst.json`. After review, record the SHA-256 of the UTF-8 string returned by `reviewKey(ticker, brief)` as `reviewDigest`. This pins the exact copy and attribution to the evidence. Changing any of these requires review again. A digest guards against accidental edits and does not authenticate who performed a review.
3. Run `npm run memos:refresh` to rebuild `src/data/briefs.json`. The existing universe refresh also runs this step after updating prices and statements. If evidence changes, the corresponding AI draft drops out of publication and a local interpretation replaces it. Revisit the affected drafts after quarterly filings. No background job purchases AI calls.
4. Review the diff, including warnings, missing methods, forecast years and count of published drafts. Run `npm run memos:check -- --require-reviewed` to require reviewed coverage of the entire saved universe. The server verifies each requested memo against the publication index and falls back to a local interpretation if the text or attribution has changed. Inspect the rendered memo and linked figures before release.

The server verifies the signed attribution before sending the requested issuer’s memo with generic AI labels. The client compares the evidence digest before showing saved copy. An edit or a mismatch selects a local model interpretation. Operating companies can request a custom AI note after an edit. That action sends the displayed evidence to the configured provider. Reading a note never triggers it. The check considers formatted values and local metric, period and scenario language. It cannot prove causal claims, distinguish every repeated number or determine whether a valuation assumption is economically sound. Check the linked fact and read the model caveats.

For example, APD’s projected cash flow already rises sharply over the forecast. The research question is whether completed investments generate incremental earnings earlier than assumed. For IFF the relevant issue is inconsistent continuing-operations periods. The note withholds a DCF conclusion until that basis can be reconciled.

## Browser verification

With a local demo running on port 3147, run `node scripts/check/memos.mjs`. Set `PORT` for another local port. The check uses Chrome and Playwright WebKit, blocks AI generation and verifies that the two evidence views start closed, list the right amounts and work by touch and keyboard. WebKit checks simulate mobile devices.
