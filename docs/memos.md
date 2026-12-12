# Valuation memos

The December 2026 pilot covers AAPL, AMZN, APD, DD, GOOGL, IFF, LIN, MSFT, NVDA and PPG. GPT-6.3 Astra Low wrote the drafts from DeepValue model evidence. We edited the copy and checked its figures. The other 413 operating companies and 77 specialist issuers use rules-based interpretations. These are saved analyses of model scenarios, with further diligence framed as questions. The writer did not independently read new filings or interview management.

## Publication and refresh

1. Run `npm run memos:check` with Node 24. The check reconstructs the starting models from public demo data, checks the schema, verifies numeric references and compares the resulting archive with the checked-in file. This step does not call a model.
2. Use `npm run --silent memos:check -- --evidence` to produce JSON lines for editorial review. Each row carries a SHA-256 digest. Keep edited work and its original digest, date and model together in `src/ai/saved/analyst.json`. Never replace a digest to make stale prose eligible.
3. Run `npm run memos:refresh` to rebuild `src/data/briefs.json`. The existing universe refresh also runs this step after updating prices and statements. If evidence changes, the corresponding AI draft drops out of publication and a local interpretation replaces it. Revisit the affected drafts after quarterly filings. No background job purchases AI calls.
4. Review the diff, including warnings, missing methods, forecast years and count of published drafts. Run the checks again and inspect the actual memo and linked figures before release.

The server sends only the requested issuer’s entry. The client compares the evidence digest before showing saved copy. An edit or a mismatch selects a local model interpretation. Operating companies can request a custom Claude note after an edit. That action sends the displayed evidence to the configured provider. Reading a note never triggers it. The check considers formatted values and local metric, period and scenario language. It cannot prove causal claims, distinguish every repeated number or determine whether a valuation assumption is economically sound. Check the linked fact and read the model caveats.

For example, APD’s projected cash flow already rises sharply over the forecast. The research question is whether completed investments generate incremental earnings earlier than assumed. For IFF the relevant issue is inconsistent continuing-operations periods. The note withholds a DCF conclusion until that basis can be reconciled.
