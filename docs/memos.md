# Valuation memos

The Dec 11, 2026 snapshot had a reviewed memo for each of its 500 companies. One AI model drafted each memo from the company's DeepValue evidence, using the same instructions and figure rules as the in-app memo writer (`src/ai/memo.ts`). A second AI model reviewed each draft against that evidence. Code checked every figure and date against the evidence and flagged comparisons with the quote for attention. The reviewer read each memo's argument against the evidence and corrected what did not hold. The memos explain a valuation question and what to check in the next filing. The review did not include independent verification of the underlying filings or management interviews.

The first set of memos, drafted on Dec 12, 2026 from Dec 8 prices, is kept unchanged as historical research.

## Reading a memo

The Memo tab opens on the **Saved AI memo** while the model on screen produces exactly the evidence the memo was written from. The comparison is the full evidence key: every label and figure, the issuer and, for specialists, the quote and its date. Each figure in the memo links to its source. If a figure cannot be found among the current facts, or a date is unsupported, the tab shows the current model brief instead and never shows a partly struck memo. After an edit, or once a refresh changes the evidence, the tab leads with the **Current model brief**. This brief is calculated locally from the model and the assumptions on screen, and its price date follows the quote. **Cited figures** lists amounts in reading order and keeps the units as written. **Full model evidence** holds the broader model and notes. Both start closed.

Once a refresh changes the evidence, the reviewed memo stays beneath the live brief as dated research, headed **Reviewed memo · Dec 11, 2026 close**, unless a rule below has withdrawn it. A link beside the live brief's title jumps to it. The close is stated before the memo's first figure, and that label stays in view under the company bar for as long as any part of the dated memo is on screen. Every figure in the dated memo is read from the evidence stored with the memo, never from the model on screen: selecting one shows the amount as written, with its scale ("$1,340 million"), and opens its stored label and value at that close, marked **Stored with a dated memo** in the Sources panel, and **Stored evidence** lists every input and note the memo was written from. Edits do not change it. If any figure or date in it cannot be found in its stored evidence, the dated memo is not shown at all.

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

When both links appear, **Dec 11 memo** jumps to the dated memo below the live brief. **Dec 8 archive** (otherwise **Reviewed research**) opens the separate historical view at `/research/<ticker>`. The original model used Dec 8, 2026 prices. The drafts were saved on Dec 12, 2026. Follow an amount in the headline, text or cited figures to its original fact, including the formula or filing link where supplied. Later quotes, filings and edits cannot change this evidence. The company link requires the original ticker and SEC issuer identifier to agree.

After an edit, an operating company can also use a custom AI memo if a provider is configured. Only requesting the memo sends the displayed evidence to that provider. **Compare model inputs** retains the original and current figures side by side if the custom memo goes stale.

## Current memos

`src/ai/saved/memos-2026-12-11.json` holds the reviewed drafts for that snapshot. Each record has its evidence key (`evidence`), the SHA-256 digest of that key (`digest`), the drafting and review attribution, and a review digest over the issuer, evidence digest, date, attribution and exact text. `src/data/briefs.json` pins matching drafts by `digest` and `reviewDigest`. The company page reads the file from disk and serves an issuer's memo only if the evidence matches its digest and the pin and review digest verify. The browser then compares the evidence key with the open model before showing it. The public page labels both the writer and the reviewer as AI.

A refresh can leave all, some or none of the drafts pinned. Even a new price date changes the evidence key. For each changed issuer, `memos:refresh` stores a dated local brief and any applicable `reviewReasons`, the queue against the Dec 8 research. The reviewed draft stays in its archive. The local brief keeps a `dated` pin to it: the draft's evidence `digest`, its `reviewDigest`, the close it was written on (`asOf`), the issuer it is about (`cik`, and its name then, `company`, both from the basis below) and, when a rule withdrew it, the `stale` reason codes and the first close at which it was withdrawn (`withdrawn`, on or after `asOf`), always together. A withdrawn memo whose codes are empty or not all known rules, or whose `withdrawn` close is missing or earlier than `asOf`, is hidden without a notice. The company page serves a dated memo only if the page's issuer has the pin's CIK, the pin, the evidence digest and the review digest verify, and every figure and date in the memo is found in its stored evidence, read against the issuer's name at the memo's close. If a refresh gives the ticker to another issuer (another CIK), `memos:refresh` attaches no pin at all, dated or withdrawn, and the review queue records the new issuer.

`src/data/memo-basis-2026-12-11.json` records, for each reviewed memo, what its stored evidence does not say: the issuer's SEC CIK and name at that close, the headline's method and peer multiple, the latest 10-Q or 10-K in the statements it was written on and the transaction note in force. `memos:check -- --basis` wrote it once, while every memo was pinned on exactly its evidence. Every later run checks each pinned memo's basis and the price, headline and range in its stored evidence against the model, to the cent. Once a memo is dated, nothing can recompute its basis, so `src/workspace/memoBasis.ts` fixes the file by its SHA-256 checksum, as the Dec 8 archive is fixed. A new memo set needs its own basis file, written while that set is pinned.

## Publication and refresh

1. Run `DATA_MODE=demo npm run memos:check` with Node 24. It validates the historical archive independently, reconstructs the active models, checks the evidence and verifies the checked-in publication index. It makes no AI calls. Missing active quotes or sources, invalid evidence, unsupported figures or dates and altered history fail the check.
2. Use `npm run --silent memos:check -- --evidence` for JSON lines with quote context, facts and evidence digests. A hash detects changes without authenticating who performed a review.
3. Run `npm run memos:refresh` in the candidate checkout to rebuild only `src/data/briefs.json`. A memo reviewed on exactly the current evidence is referenced by digest. Changed evidence invalidates the match, so the record contains a dated local brief instead. A new issuer, changed filing list, method or change to the model's interpretation after removing numeric amounts adds `reviewReasons` to the affected record. The command also prints the queue. It never orders a review. The Memo tab shows a reviewed memo as current only while it matches. Otherwise it leads with the recalculated brief and keeps the reviewed memo beneath it as dated research, unless a rule withdrew it.
4. Run `npm run --silent memos:stale` for the memo-rewrite lane. After the same checks as `memos:check`, it prints JSON: the memo set, its close, the tickers whose reviewed memo stays as dated research (`dated`) and, for each withdrawn memo (`stale`), the close it was first withdrawn at (`since`) and its reasons as `{ code, detail }`: this week's with the figures on both sides in `detail`, and any carried from an earlier week named as carried. `unbound` lists the reviewed memos not attached because their ticker now names another issuer. It makes no AI calls and orders no review.
5. Run `npm run memos:check -- --require-reviewed` **only for a fully reviewed baseline**. A subsequent quote-only roll should fail that stricter condition. The normal gate still requires every historical review and every active claim to verify. The numeric check uses formatted values and nearby metric, period and scenario language. It cannot prove causal claims or distinguish every repeated number. Inspect the linked evidence and model caveats.

## Memo lane

`.github/workflows/memos.yml` writes new reviewed memos for the issuers whose memo a rule withdrew, and only those, then proposes them as a pull request for the owner to merge. Paid AI is off by default. With the switch off or a key missing, a run makes no call, opens nothing, writes why in its summary and ends green. Code is in `scripts/memos/`; tests in `tests/scripts/memo*.test.ts` run it end to end with mock services and no key.

### When it runs

- After the **Refresh S&P 500 data** workflow completes on main, if that run's `publish` job succeeded. A run whose release published nothing stops at once.
- By dispatch: `rewrite` runs the lane on main as it is; `status` only reports.
- Weekly on Monday at 14:00 UTC, to report.

### What a run does

1. **Lists.** `npm run --silent memos:stale` gives every withdrawn memo with its reasons and, under `rewrite`, what a new memo for each would be written from at this close: the facts, the evidence key and its digest, and a basis record (CIK, name, method, multiple, latest periodic report, transaction note). An issuer withheld pending SEC review is not rewritten.
2. **Plans, with no key.** The plan stops and calls nothing, giving the reason, when paid AI is off (`DEEPVALUE_MEMO_AI` is not `true`, or `DEEPVALUE_STOP` is `true`), either key is missing, nothing is withdrawn, the drafter or reviewer has no price, an earlier memo proposal is still open, the month's spend cannot be read, three faults cannot be planted, or the caps leave no room for one memo. Otherwise it takes the withdrawn memos oldest first, as many as the allowance covers (at most 300), and defers the rest with the reason.
3. **Reserves.** Before the first call it records the run's whole allowance in the ledger. If that record cannot be written, nothing is called.
4. **Drafts.** Claude Sonnet 5.5 (`claude-sonnet-5-5`) at medium effort writes each memo through the Message Batches API, from the in-app memo prompt and request (`src/ai/memo.ts`) with the same structured output. A batch not finished after 150 minutes is cancelled, and what it had not finished counts as a timeout. Code then checks each draft: its shape (four sections, caveats, 300 to 900 words, at most 6,000 characters, no Markdown), every figure and date against the facts, the direction of every comparison written between two figures, every claim about all the methods against each method's value (a withheld method fails it), and any recommendation, rating, price target or forecast of the share price. A draft that fails is redrafted once, told what failed. A truncated, invalid, errored, expired, cancelled or timed-out request is also tried once more. A refusal or an invalid request is not. Batches do not take the in-app client's refusal fallback, so a refused memo stays withdrawn.
5. **Plants three faults.** Three reviewed memos that are not being rewritten each get one fault: a figure moved by 13%, a comparison with the quote turned around, and advice to buy. There must be exactly one of each, and code must fail each under its own rule.
6. **Reviews.** Astra 6.3 (`gpt-6.3-astra`) at high reasoning effort reads each memo against its facts through the OpenAI Responses API, with a strict JSON schema and nothing stored by the provider. It returns `approve`, `edits` (exact find and replace inside one labelled part, at most 12) or `reject`, with the numbers of the rules the memo breaks. The planted memos go first. The reviewer must reject each one outright and name the rule its fault breaks: rule 1 for the figure, rule 2 for the comparison and rule 5 for the advice. Edits never count, because a reviewer can turn one fault into another the code checks miss. If the reviewer approves a planted memo, edits it, rejects it without naming its rule, or cannot review it, no new memo is reviewed and the run publishes nothing. The proposal job checks the same again. A review that times out, errors, is cut off or comes back malformed is tried once more; a refused one is not. Six reviews run at once, a rate limit is waited out for up to a minute, and no review starts more than 120 minutes into the step, so the step always records what it spent.
7. **Decides.** Code applies the reviewer's edits only where each one's text occurs exactly once, then runs every check again. A memo that fails, or repeats another memo's headline or summary, is rejected. If more than 20% of the memos attempted fail or are rejected, none is published.
8. **Re-pins.** The new records replace the withdrawn ones in `src/ai/saved/memos-2026-12-11.json`. Each carries its evidence, digest, date, both attributions, review digest and its own `basis`. `scripts/briefs.ts` (`memos:check`, `memos:refresh`) and the company page (`src/workspace/savedMemos.ts`) read a record's own basis before the Dec 11 basis file, which stays fixed by its checksum. `memos:refresh` then pins each new memo as current in `src/data/briefs.json`. `memos:check` and the snapshot build must pass.
9. **Checks the patch.** `scripts/memos/allowed.mjs` refuses any change outside those two files, an added, deleted or renamed file, a mode change, a change to an issuer that was not rewritten, a record without its evidence, attribution or basis, a memo on the evidence it replaces, and a file in another format. The patch, the result and the resulting Git tree are bound by SHA-256 and passed to the next job.
10. **Proposes.** The `propose` job runs on the trusted main branch with no key and installs nothing. It checks everything again from scratch, stops if main has moved or a memo proposal is open, commits the exact tree on the base as `github-actions[bot]`, pushes `memos/<date>-<tree>`, opens a pull request and dispatches CI for that snapshot and tree. It never merges.

### Switches and caps

| Setting | Kind | Default | Effect |
|---|---|---|---|
| `DEEPVALUE_MEMO_AI` | Repository variable | unset | Paid AI runs only when this is exactly `true` |
| `DEEPVALUE_STOP` | Repository variable | unset | `true` also stops the lane and its proposals |
| `DEEPVALUE_MEMO_RUN_CAP_USD` | Repository variable | `60` | Most one run may spend, in dollars |
| `DEEPVALUE_MEMO_MONTH_CAP_USD` | Repository variable | `200` | Most the lane may spend in a calendar month (UTC) |
| `DEEPVALUE_MEMO_REVIEWER_PRICE` | Repository variable | unset | `gpt-6.3-astra:<input>/<output>`, dollars per million tokens. Without it, or for another model id, the lane does not call the reviewer |
| `ANTHROPIC_API_KEY` | Secret in the `memo-ai` environment | none | Given to the draft step only |
| `OPENAI_API_KEY` | Secret in the `memo-ai` environment | none | Given to the review step only |

A malformed cap stops the run instead of being read as no cap. `scripts/refresh/policy.ts` keeps paid AI off for the weekly refresh itself, whatever these say.

### Spending guard and ledger

Every cost is estimated before the call that could incur it, at list price and on the worst case: one token for each byte of input and of the structured-output schema, a thousand for the request's framing, plus the whole output limit (16,000 tokens for a draft, 12,000 for a review). Drafts are priced from `src/ai/spend.ts` and halved for Batches. A memo's review is reserved before the memo exists, on its facts and the longest memo the checks pass. A run may spend the smaller of the run cap and what is left of the month cap. The plan admits memos only while their drafts, their reviews and the three planted reviews all fit. A redraft is paid only from what is left once every review still to come is held back. Each review reserves its ceiling before it is sent. Actual spend comes from the APIs' usage fields: for drafts, input, output and cache tokens at half price; for reviews, input and output at the configured price, with cached input counted at full price.

A request whose billing the lane cannot confirm keeps its whole ceiling, in the run's accounts and in the ledger, and that reservation is never released for another call. That covers a review that timed out, lost its connection, met a server error or came back unreadable, any answer with missing or malformed usage, a batch whose creation timed out or met a server error, a batch request with no result line, and every request in a batch that was cancelled at the deadline and never ended. The Batches API does not bill errored, canceled or expired requests, and an HTTP 4xx refusal (including a rate limit) is not billed, so those count as nothing. Neither service retries behind the lane's back: the Anthropic client's automatic retries are off, and the reviewer is one `fetch` per attempt with no SDK. No batch is sent after the drafting deadline, and no redraft batch with less than 20 minutes before it.

The ledger is the repository's own artifacts. Before the first call the run uploads `memo-ledger-<YYYY-MM>-r<run>-a<attempt>-reserve-<cents>`. Once both paid steps have recorded their spend it adds `...-actual-<cents>`, also after a later step fails. The month's spend is each attempt's actual amount, or its whole reserve if it never recorded one. Ledger artifacts are kept 62 days. If the artifact list cannot be read, the lane makes no call. Deleting ledger artifacts would understate the month, so leave them.

At the plan's estimates, about 5,000 tokens in and 3,000 out, a draft costs about $0.02 on Batches. Its worst-case reserve is about $0.09. A review's cost depends on the reviewer's price, which has not been confirmed.

### Weekly status

The `status` job writes the report with read access only, and `post-status` posts it as the issue **Memo lane status**, created by `github-actions[bot]` and updated in place. Where issues are unavailable it goes in the run summary. The report gives the switches, which keys the last lane run found, the reviewer's price and the caps, the month's spend from the ledger and the last run's, the memos (current, dated, withdrawn, not attached, and from the last run attempted, rewritten, rejected, failed and deferred, with the planted faults), the issuers withheld pending SEC review with their filings, and the releases published on filed statements with a note. Nothing is sent outside GitHub.

### Permissions

The workflow grants nothing by default. `lane` holds the `memo-ai` environment and reads contents, actions and pull requests. Each key reaches only its own step. `propose` can write contents and pull requests and dispatch CI, and has no environment, key or package install. `status` reads contents and actions. `post-status` can write issues and checks out nothing. Every action is pinned by commit and no checkout keeps credentials. `lane` runs one at a time.

### Turning it on

1. Approve the spend and choose the caps. The defaults are $60 a run and $200 a month.
2. Confirm the reviewer's API model id and price with OpenAI. If the id is not `gpt-6.3-astra`, change `REVIEWER_MODEL` in `scripts/memos/config.ts` through a reviewed pull request. Then set `DEEPVALUE_MEMO_REVIEWER_PRICE` to `<id>:<input>/<output>`.
3. Create the `memo-ai` environment under Settings → Environments. Limit it to the `main` branch, and add `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` to it as environment secrets, not repository secrets. If the environment requires a reviewer, each rewrite run waits for that approval. Status runs do not use it.
4. Optionally set `DEEPVALUE_MEMO_RUN_CAP_USD` and `DEEPVALUE_MEMO_MONTH_CAP_USD`.
5. Set `DEEPVALUE_MEMO_AI=true`. The next published data release runs the lane. Dispatching `rewrite` runs it at once, and it calls nothing if no memo is withdrawn.
6. Read the run summary and the pull request. CI runs on the exact proposed tree. Merge it yourself.

To turn it off, unset `DEEPVALUE_MEMO_AI` or set `DEEPVALUE_STOP=true`. Removing the keys also stops it.

## Immutable Dec 8 evidence

The source was a clean export of `2230f1852b6036d540b102beb481a23ec5463733` using saved demo data. The archive retains 500 reviewed drafts in `src/ai/saved/analyst.json` and 27,782 facts and notes with 5,780 citation links in `src/ai/saved/research-2026-12-08.jsonl`. Each line preserves the original fact order, source details, quote date, issuer, method and review reference. Specialist records append the formatted quote for the citation reader. The original digest uses the specialist price and date in the subject key. Operating records include the dated price directly in the fact list.

The server checks the archive checksum, issuer index, evidence digest, exact text and attribution digest and the ordered citation links. It serves one verified note with generic AI labels. If verification fails, the page reports that the research is unavailable. Keep this version immutable when adding future reviews. A new review needs separate versioned evidence, its draft and independent verification.

## Browser verification

With a local demo running on port 3147, run `node scripts/check/memos.mjs`. Set `PORT` for another local port and `MEMO_SHOTS` to a folder to keep a screenshot of each tab checked. The check uses Chrome and Playwright WebKit, blocks AI generation and checks the current model and its two evidence controls, opens the historical note, follows a citation back to its original label and value and returns to the current brief. WebKit checks simulate mobile devices.

On a refreshed snapshot, the check adds a dated memo at 1366×900 in Chrome and at 390×844 and 844×390 in WebKit, and a withdrawn one at 1366×900 and 390×844. For a dated memo it checks that the close comes before the first figure and is still in view, uncovered, deep in the memo's last section, that every figure opens its stored fact at that close, marked as stored with the memo rather than entered by the analyst, and none opens the live model, that an inline figure written with a scale keeps it in the Sources panel, in the live brief and the dated memo alike, that the jump link and the stored evidence work and, in Chrome, that keyboard focus passes through the live brief and its evidence before the dated memo. For a withdrawn memo it checks the notice and that no dated memo is shown. On the committed snapshot every memo is pinned, so these journeys do not run.
