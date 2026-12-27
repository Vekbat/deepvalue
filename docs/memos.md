# Valuation memos

The Dec 11, 2026 snapshot had a reviewed memo for each of its 500 companies. One AI model drafted each memo from the company's DeepValue evidence, using the same instructions and figure rules as the in-app memo writer (`src/ai/memo.ts`). A second AI model reviewed each draft against that evidence. Code checked every figure and date against the evidence and flagged comparisons with the quote for attention. The reviewer read each memo's argument against the evidence and corrected what did not hold. The memos explain a valuation question and what to check in the next filing. The review did not include independent verification of the underlying filings or management interviews.

The first set of memos, drafted on Dec 12, 2026 from Dec 8 prices, is kept unchanged as historical research.

## Reading a memo

The Memo tab opens on the **Saved AI memo** while the model on screen produces exactly the evidence the memo was written from. The comparison is the full evidence key: every label and figure, the issuer and, for specialists, the quote and its date. Each figure in the memo links to its source. If a figure cannot be found among the current facts, or a date is unsupported, the tab shows the current model brief instead and never shows a partly struck memo. After an edit, or once a refresh changes the evidence, the tab leads with the **Current model brief**. This brief is calculated locally from the model and the assumptions on screen, and its price date follows the quote. **Cited figures** lists amounts in reading order and keeps the units as written. **Full model evidence** holds the broader model and notes, and under them any figure a slot memo cites that the model's facts do not list, such as a quartile. Both start closed.

Once a refresh changes the evidence, the reviewed memo stays beneath the live brief as dated research, headed **Reviewed memo · Dec 11, 2026 close**, unless a rule below has withdrawn it. A link beside the live brief's title jumps to it. The close is stated before the memo's first figure, and that label stays in view under the company bar for as long as any part of the dated memo is on screen. Every figure in the dated memo is read from the evidence stored with the memo, never from the model on screen: selecting one shows the amount as written, with its scale ("$1,340 million"), and opens its stored label and value at that close, marked **Stored with a dated memo** in the Sources panel, and **Stored evidence** lists every input and note the memo was written from, then a slot memo's other figures. Edits do not change it. If any figure or date in it cannot be found in its stored evidence, the dated memo is not shown at all.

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

The reviewed memos come from two files (`src/workspace/memoSet.ts`). `src/ai/saved/memos-2026-12-11.json` holds the reviewed drafts for the Dec 11 snapshot. It is historical: it never changes, and its SHA-256 checksum is fixed in `memoSet.ts`, so tests can use it as a fixed fixture. `src/ai/saved/memos-rewritten.json` holds each memo the memo lane rewrote, in place of that issuer's Dec 11 record; it is absent until the first rewrite is merged, and a later rewrite replaces the record again. Each record has its evidence key (`evidence`), the SHA-256 digest of that key (`digest`), the drafting and review attribution, and a review digest over the issuer, evidence digest, date, attribution and exact text. A rewritten memo's review digest also binds its `slots` (see Slot memos) and its whole `basis`, so none of the fields its stale rules read (CIK, name, method, multiple, latest report, transaction note) can change without a fresh review; a Dec 11 record has no basis of its own and keeps the original digest. `src/data/briefs.json` pins matching drafts by `digest` and `reviewDigest`. The company page reads both files from disk and serves an issuer's memo only if the evidence matches its digest and the pin and review digest verify. The browser then compares the evidence key with the open model before showing it. The public page labels both the writer and the reviewer as AI.

A refresh can leave all, some or none of the drafts pinned. Even a new price date changes the evidence key. For each changed issuer, `memos:refresh` stores a dated local brief and any applicable `reviewReasons`, the queue against the Dec 8 research. The reviewed draft stays in its archive. The local brief keeps a `dated` pin to it: the draft's evidence `digest`, its `reviewDigest`, the close it was written on (`asOf`), the issuer it is about (`cik`, and its name then, `company`, both from the basis below) and, when a rule withdrew it, the `stale` reason codes and the first close at which it was withdrawn (`withdrawn`, on or after `asOf`), always together. A withdrawn memo whose codes are empty or not all known rules, or whose `withdrawn` close is missing or earlier than `asOf`, is hidden without a notice. The company page serves a dated memo only if the page's issuer has the pin's CIK, the pin, the evidence digest and the review digest verify, and every figure and date in the memo is found in its stored evidence, read against the issuer's name at the memo's close. If a refresh gives the ticker to another issuer (another CIK), `memos:refresh` attaches no pin at all, dated or withdrawn, and the review queue records the new issuer.

`src/data/memo-basis-2026-12-11.json` records, for each reviewed memo, what its stored evidence does not say: the issuer's SEC CIK and name at that close, the headline's method and peer multiple, the latest 10-Q or 10-K in the statements it was written on and the transaction note in force. `memos:check -- --basis` wrote it once, while every memo was pinned on exactly its evidence. Only `--basis` requires a single close. Rewritten and historical memos can stay pinned together on different closes. Every later run checks each pinned memo's basis and the price, headline and range in its stored evidence against the model, to the cent. Once a memo is dated, nothing can recompute its basis, so `src/workspace/memoBasis.ts` fixes the file by its SHA-256 checksum, as the Dec 8 archive is fixed. A new memo set needs its own basis file, written while that set is pinned.

## Publication and refresh

1. Run `DATA_MODE=demo npm run memos:check` with Node 24. It validates the historical archive independently, reconstructs the active models, checks the evidence and verifies the checked-in publication index. It makes no AI calls. Missing active quotes or sources, invalid evidence, unsupported figures or dates and altered history fail the check.
2. Use `npm run --silent memos:check -- --evidence` for JSON lines with quote context, facts and evidence digests. A hash detects changes without authenticating who performed a review.
3. Run `npm run memos:refresh` in the candidate checkout to rebuild only `src/data/briefs.json`. A memo reviewed on exactly the current evidence is referenced by digest. Changed evidence invalidates the match, so the record contains a dated local brief instead. A new issuer, changed filing list, method or change to the model's interpretation after removing numeric amounts adds `reviewReasons` to the affected record. The command also prints the queue. It never orders a review. The Memo tab shows a reviewed memo as current only while it matches. Otherwise it leads with the recalculated brief and keeps the reviewed memo beneath it as dated research, unless a rule withdrew it.
4. Run `npm run --silent memos:stale` for the memo-rewrite lane. After the same checks as `memos:check`, it prints JSON: the memo set, its close, the tickers whose reviewed memo stays as dated research (`dated`) and, for each withdrawn memo (`stale`), the close it was first withdrawn at (`since`) and its reasons as `{ code, detail }`: this week's with the figures on both sides in `detail`, and any carried from an earlier week named as carried. `unbound` lists the reviewed memos not attached because their ticker now names another issuer. It makes no AI calls and orders no review.
5. Run `npm run memos:check -- --require-reviewed` **only for a fully reviewed baseline**. A subsequent quote-only roll should fail that stricter condition. The normal gate still requires every historical review and every active claim to verify. The numeric check uses formatted values and nearby metric, period and scenario language. It cannot prove causal claims or distinguish every repeated number. Inspect the linked evidence and model caveats.

## Memo lane

`.github/workflows/memos.yml` writes new reviewed memos for the companies whose memo a rule withdrew, and only those, then proposes them as a pull request for the owner to merge. The writer never types a figure (see Slot memos). Paid AI is off by default. With the switch off or a key missing, a run makes no call, opens nothing, writes why in its summary and ends green.

Code is in `scripts/memos/`; tests in `tests/scripts/memo*.test.ts` run it with mock services and no key. `memoLaneCycle.test.ts` runs the workflow's own steps end to end on a scratch copy of the publication files: a release withdraws memos, the lane drafts and reviews them on mock answers, `memos:refresh` pins the new ones, `memos:check` passes, `propose.mjs` commits them, one memo is then left out with no call, and a memo that failed comes first in the next run's plan.

| File | Holds |
|---|---|
| `lane.ts` | The plan, and what the answers come to |
| `paid.ts`, `reviewBatch.ts` | What is sent, what it may cost and how each answer is tied to its request. The probe uses the same code |
| `faults.ts`, `faults.json`, `planted.ts` | The reviewer's saved test faults and its score; code's own three |
| `ledger.ts`, `budget.ts`, `config.ts`, `models.ts` | The spending ledger, prices, limits and settings |
| `run.ts`, `records.ts`, `seal.ts`, `status.ts` | The workflow's steps, their records and the reports |
| `propose.mjs`, `allowed.mjs` | The proposal, and what it may change |

### When it runs

- After the **Refresh S&P 500 data** workflow completes on main, if that run's `publish` job succeeded. A run whose release published nothing stops at once.
- By dispatch: `rewrite` runs the lane on main as it is; `exclude` proposes the last run's memos again without some of them (see Leaving a memo out); `clear` does the same with memos a pilot held and a person has read (see Reading a held memo); `status` only reports; `probe` pays for one test and publishes nothing (see Probe).
- Daily at 06:41 UTC, only while `DEEPVALUE_MEMO_AI` is `true`, to collect a review batch an earlier run left running and propose its memos (step 1). A daily run never plans or drafts new memos.
- Weekly on Monday at 14:00 UTC, to report.

### What a run does

1. **Collects a review batch left running.** Only while paid AI is on: with `DEEPVALUE_MEMO_AI` not `true` or `DEEPVALUE_STOP` `true`, the run lists nothing, reads nothing, settles nothing and calls nothing. Before anything is planned, a step with the GitHub token and no key looks for a review batch that a run of this workflow on main left running and no run on main has settled, oldest first. It checks the record that run kept with the batch: `memo-pending-r<run>-a<attempt>`, holding the plan, the drafts and the batch, kept 62 days. The run's own record, `memo-result-<run>-<attempt>`, holds a second copy, used when the first is gone or cannot be downloaded. The three must carry each other's seals, name the reviewer's model, effort and mode, and add up to the pending amount in the ledger for the batch the ledger names. A run stopped before it uploaded that ledger record has only its reserve there: its batch is collected all the same if it fits in the reserve, and the reserve is what stays counted. The month's whole ledger is verified first, as for a plan: while it cannot be, nothing is read, proposed or settled, and the batch can be collected later. Each review in it is then made again from the plan and the drafts, and must have the same digest and the same ceiling, so a ceiling moved from one request to another, a lowered price or an edited draft makes the record unreadable even when the total is unchanged. So does a change to the prompts or the checks, until it is undone: merge one only while no review batch is pending. A second step, with the OpenAI key and no token, reads the batch. Neither makes a paid call. If the batch has ended, the run decides on and proposes those memos (steps 7 to 10) instead of planning new ones. The batch is settled only once what becomes of its memos is durable: by the `propose` job right after it opens the pull request, or, when none can be published, by the lane once its own record is uploaded. If anything fails in between, the batch stays pending and the next run collects it again. If it is still running, this run calls nothing. Nor does it start anything new when it has settled one batch unread and another still waits: the next run collects that one first. The API ends every batch within 24 hours; one still running 25 hours after it was sent is cancelled, and once it has ended every review in it with no result counts at its ceiling and fails.

   **A batch is never written off because it could not be read once.** A listing or download that fails, a provider that does not answer, or a batch that has not ended means that this run calls nothing and the next one tries again. From 25 hours after the lane job began (or the run's creation, when the job start is missing), each such run ends red and names the day the batch will be given up, and the weekly status says that it needs a person. It is settled unread, at the amount already counted, only when its reviews cannot be had any more: 32 days after that start, since OpenAI deletes a batch's results 30 days after it writes them, or after 25 hours if what the run saved with it is not what it wrote (a broken seal, or totals that do not match the ledger). Its memos then stay withdrawn, and the run and every weekly status that month say that paid reviews were never read. With paid AI off no run collects: turn it on before that day.
2. **Lists.** `npm run --silent memos:stale` gives every withdrawn memo with its reasons and, under `rewrite`, what a new one would be written from at this close: the evidence key and its digest, the basis record, and `slots`, the figures, statements, relations and watch items a slot memo is written from. A company that can have no slot memo carries the reason in `deferred` instead: an insurer, bank or REIT, or a company whose valuation is withheld. An issuer withheld pending SEC review is not listed there at all.
3. **Plans, with no key.** It stops and calls nothing, giving the reason, when paid AI is off, either key is missing, nothing is withdrawn, the writer or reviewer has no price, an earlier memo proposal is still open, main has moved since the run started or a data refresh is running, the month's spend cannot be read or verified, the saved test faults cannot be used, code misses one of its own three faults, the reviewer's last two full scores each raised an alarm and no person started the run, or the caps leave no room for one memo. Otherwise it takes the companies that have waited the most runs first, one whose memo was held for reading, then one whose memo failed, then one that was never tried, then the longest withdrawn, as many as the allowance covers (at most 300, or 25 in the pilot), and leaves the rest for a later run with the reason.
4. **Reserves.** The run reserves the most it could cost: two drafts and one review for each memo and one review for each test fault. The reserve is in the ledger before the first call. The run then checks that it is listed, reads the month again, and calls nothing unless the total holds that reserve and is within the month cap. Before the draft step and again before the review step it checks that main has not moved and no data refresh is running; if either has, no further call is made. A stop before drafting defers the planned memos, counts none as attempted and ends green. One before the review leaves the drafts unreviewed and ends red.
5. **Drafts.** Claude Sonnet 5.6 (`claude-sonnet-5-6`) at medium effort writes each memo in slots through the Message Batches API, with up to 6,980 output tokens. Code fills in the figures and checks each draft (see Slot memos). One that fails is asked for once more, told what failed. So is a request that came back cut off, invalid, errored, expired, cancelled or timed out, but **never one whose bill is unknown**: it may still run and be charged. A refusal is not tried again. A batch not finished after 150 minutes is cancelled, and what it had not finished counts as a timeout. Each request's `custom_id` names its place and attempt and ends in a digest of the run, the company and everything it asks, so another batch's answer is never taken for it.
6. **Reviews.** Astra 6.3 (`gpt-6.3-astra`) at low effort reads each draft that passed, and eight saved memos with one known fault each, once, in one OpenAI batch at half the standard price, with up to 4,000 output tokens a review. If no draft passed, nothing is reviewed. A review is sent only while the reserve covers its ceiling, and none is unless it covers all eight test faults', since a run that does not ask them publishes nothing. Each request's `custom_id` is unique to the run and carries a digest of the exact text, model and effort; a verdict counts only for that request. Each request stores nothing with the provider and asks for no cache writes (`prompt_cache_options: {mode: "explicit"}`); any cached or written tokens the usage reports are still priced. The batch the API returns, on every read, must have the id, input file, endpoint and metadata the run sent. A result line for a request the run did not send makes the whole batch untrusted: every review in it counts at its ceiling and gives no verdict. A review that expired or was cancelled, or was refused with a 4xx response and no usage, is not billed. Any other error, a malformed or doubled line, and an answer from another model or effort count at that review's ceiling, give no verdict and fail that memo alone. The step waits up to 120 minutes. A batch still running then is left running and never cancelled: a later run collects it (step 1).
7. **Decides.** Code applies the reviewer's edits, checks each memo again and settles each on its own. **It accepts a memo only as its writer wrote it**, with every sentence and heading compared. One the reviewer edited is never accepted by code: a weekly run leaves it out, and a pilot holds it for a person if it passes every other check (see Reading a held memo). A memo is also left out, with its reasons, when its draft or review failed, the reviewer rejected it, an edit could not stand, it repeats another memo's headline or summary, or the data changed since it was drafted. **The others go on.** The whole run is held only for the reasons under What stops a run.
8. **Re-pins.** The new records go into `src/ai/saved/memos-rewritten.json`, added or in place of an earlier rewrite of the same issuer, in the Dec 11 set's issuer order. The Dec 11 set itself is never written. Each record carries its evidence, digest, date, both attributions, its own `basis`, the memo in plain words, its `slots` and a review digest over all of them. `memos:refresh` pins each new memo as current in `src/data/briefs.json`. `memos:check` and the site build must pass. If they do not, the run is held and its record says so.
9. **Checks the patch.** `scripts/memos/allowed.mjs` refuses any change outside the rewritten set and the index (the Dec 11 set included), any added file but the first rewritten set, a deleted or renamed file, a mode change, a change to an issuer that was not rewritten, a record for an issuer with no Dec 11 memo, a record without its evidence, attribution, basis or slots, a memo whose slots do not give its text word for word, a memo on the evidence it replaces, and a file in another format. The patch, the result and the resulting Git tree are bound by SHA-256 and passed to the next job.
10. **Proposes.** The `propose` job runs on the trusted main branch with no key and installs nothing. It checks everything again from scratch, the reasons to hold a run included, stops if main has moved or a memo proposal is open, commits the exact tree on the base as `github-actions[bot]`, pushes `memos/<date>-<tree>`, opens a pull request and dispatches CI for that snapshot and tree. The pull request opens with how many memos were accepted, held for reading, failed and rejected. It lists the memos, those left out and why, those held with everything a person needs to judge them, what code itself changed in a memo, and the test faults. The job requests the snapshot and tree check first so the PR check can start afterward. A dispatch error fails the job but leaves the settlement and PR outputs intact and still allows approval of the required PR check. Verify both checks before merging. The job approves only the bot's held `ci.yml` attempt associated with that open PR at its unchanged main base and pushed head ([market-refresh.md](market-refresh.md#publication-and-recovery)). Approval requires an active `memos.yml`, `DEEPVALUE_MEMO_AI=true` and `DEEPVALUE_STOP=false`. Only an explicit variable-read permission denial permits using the corresponding job-start value. Disable the workflow and cancel the job to stop a run when live switches are unreadable. If GitHub refuses, the job ends red and its summary names the run to inspect in the PR. It never merges.

**Each paid step starts once.** It records that it has started before it sends anything and never sends a second time in a run. The review step, entered again, reads the batch it saved; otherwise it stops, and the answer is a new run.

**A re-run never pays.** Only the first attempt of a workflow run may plan new work or send anything. A later attempt (**Re-run jobs** in GitHub) can still collect a batch, an earlier attempt's included; otherwise it calls nothing, ends green and says what to do instead. To write memos, start a new run with mode `rewrite`. If the earlier attempt wrote its memos and only the pull request failed, use `exclude`: it costs nothing, and needs at least one company to leave out.

Each saved record is sealed (`seal.ts`) with a digest over all it holds and over the record it was made from: the plan from its run and attempt, the drafts from the plan, the reviews from the drafts. A step checks the seals before it uses a record, and totals are added up again from the single costs. The seal finds damage and mix-ups. It is no defence against someone who can write the files.

A run that called the models and publishes nothing ends red, so the owner hears of it. One whose batch is still running ends green.

### What stops a run

One company's problem never holds up the others. A whole run is held, and publishes nothing, only for one of these:

1. Code misses one of its own three free test faults: a figure given as another, a comparison turned round, and advice to buy, written on the first company whose evidence allows them. This is tried in the plan, before anything is paid for.
2. The reviewer misses, or does not review, two or more of the run's three obvious test faults.
3. The saved records are doubled, changed or missing, or do not match their memos.
4. The finished set fails `memos:check`, the site build or the patch check.
5. The spending ledger cannot be verified.

These are reported and never hold a run: one obvious fault missed, any number of faults only a person can judge, more than half of the drafts failing, more than 20% of the edited memos failing (every weekly run with an edited memo says so: see Slot memos, step 4), and one rule causing most of the failures.

### A memo that failed

Each result carries what the next run needs (`history`): every company the run could have written for that has no new memo, how many runs it has waited, what became of it and why. The next plan puts the longest waiting first and shows the reasons in its summary. They are for the owner, and the writer is not sent them: it writes from today's evidence. The weekly status lists them, and names any company that has waited more than two runs.

A held run leaves the same history, since its memos were not published. A collected batch or a memo left out by hand does not count twice. If the last run's record cannot be read or its seal does not match, the plan says so and starts with no history; that alone stops nothing.

### Leaving a memo out

To drop a bad memo from a proposal and keep the others, with no API call:

1. Close the memo pull request.
2. Dispatch the **Memo lane** with mode `exclude`, the number of the run that wrote the memos, the companies to leave out (`COP, CBRE`) and a reason.

The run reads that run's own plan, drafts and reviews, checks their seals, settles the memos that run accepted again on today's data without the ones named, and proposes the rest as usual. **It only ever takes memos away**: one that run failed, rejected or put off stays as it was, even if what stood in its way is gone, since nobody has read it. It spends nothing and adds nothing to the ledger; the spend in its summary is the bill of the run that wrote the memos, and the weekly status says so. Each memo left out is listed in the pull request with the reason, and its company goes back in line for the next run as one that failed. To leave out another, close the new pull request and name the `exclude` run; those already left out stay out. It can also take back a memo that was cleared (below).

The same dispatch recovers a run that was held because its finished set failed `memos:check` or the build: name the memo the log blames. It is refused when the run is not the last one that wrote memos, its reviews are still running, its proposal is still open, a company named is not among the memos it accepted, none would be left, main has moved since the dispatch or a refresh is running, a record's seal does not match, the month's ledger cannot be verified, or a review batch is not settled yet (the next run would collect it and propose the memo again). A memo whose data has changed since is left for the next run. It also needs `DEEPVALUE_MEMO_AI` on, as every proposal does.

### Reading a held memo

No rule in code can say whether an edit left the rest of a memo meaning what it meant. Three rounds of rules let through a memo whose claim had lost its limit or its answer ("The shares look justified. The base DCF gives $148.28, which does not support the claim", cut to "The shares look justified."). So no edited memo is accepted by code. With `DEEPVALUE_MEMO_PILOT=true`, one that breaks no clear rule and passes every check an accepted memo passes is **held** for a person. A held memo is in no patch: merging the pull request does not publish it, and until a person names it the site keeps what it shows for that company.

Everything needed to judge the held memos is in one place, one memo after another: `held-memos.md` in the run's artifact `memo-result-<run>-<attempt>`, which the run's summary shows too. The pull request ends with the same text when it fits there, and otherwise says where to read it. A run that accepts no memo opens no pull request and ends red, since it waits for you: read its summary. For each memo it gives:

- each sentence that changed, before and after, or that it is gone;
- what Astra asked for and its reason;
- where code did something else than Astra asked, which it says in capitals: **DELETED BY CODE** or **HEADING WRITTEN BY CODE**;
- what code took out of the draft before Astra read it ("well" out of "well below"), also in capitals: **TAKEN OUT BY CODE BEFORE ASTRA READ IT**;
- why code cannot prove the change safe, with the next sentence where that may refer to one that has gone;
- the whole memo as it would be published, character for character: a draft may not use a character that the page would drop (`<`, `>`, `@`, a backtick), and a memo with a `$` that no digit follows fails, since GitHub may take it for a formula ("$5 (in US$)").

**These notes are aids, not findings.** Read the whole memo, not only the edits: a reviewer can also leave an error standing without a word. In the saved reviews, two held memos still had one that Astra had not mentioned.

To publish those you accept, with no API call:

1. Merge the run's memo pull request, or close it if you want none of it yet. Skip this if it opened none.
2. In GitHub, open **Actions**, **Memo lane**, **Run workflow**. Leave the branch on `main`, choose the mode `clear`, and give the number of the run that held them and their tickers (`COP, CBRE`). The reason is not used.
3. Review and merge the pull request it opens. If the first was merged, it holds the cleared memos alone; if it was closed, it holds the accepted ones too.

Only a memo that very run held can be named, and only by a person: a scheduled run or a bot is refused. The clearing records who made it, when, in which run, and a digest of the exact text that was read. It is saved with the memo (`slots.cleared` in `memos-rewritten.json`), listed in the pull request and never shown on the site. The person is named by their GitHub login, which is public in this repository. The proposal, its own check on main and `memos:check` each refuse a memo that is neither its writer's text nor the text a person cleared, so a change to the code or the data in between cannot put other words out under that name.

A held memo nobody names stays out, and its company is first in line in the next run. Clear before that run: `clear`, like `exclude`, works on the last run that wrote memos and is refused in the same cases. Like it, it verifies the month's ledger first, spends nothing and adds nothing to it.

**Used together or again**, the two always end with the set people have named. Each is dispatched on the last run, which may itself be a `clear` or an `exclude`; what was cleared and what was left out before carries over; and leaving a memo out wins. A memo still held can be cleared in a later dispatch. One that was cleared can be left out, and cannot be cleared again after that. Naming a memo in the wrong list, or one already cleared, is refused with the list it could be named from. A memo that was accepted or cleared and does not make the new proposal, because its data has changed or it is already on main, is named in the notes with the reason.

### The reviewer's test faults and its score

`scripts/memos/faults.json` holds 32 whole memos with one known fault each, 12 obvious and 20 subtle, with each company's evidence and a digest over the file. They are the faults of the free test of Dec 22, 2026, where Astra at low effort caught all 20 subtle ones. A run asks three obvious and five subtle ones among its own memos, so four runs ask every subtle one once and give one score out of 20. A fault whose review did not come back is asked again.

A fault is **caught** when the reviewer rejects the memo and names the faulty sentence, deletes that sentence, or takes exactly the wrong words out of it. It is **missed** when the claim plainly still stands: the memo approved, the sentence left alone while others were edited, written again with nothing new in it, or its wrong words written alone into another sentence. Everything else is for a person to judge: a comparison turned round, a "not" put in front, a shortened or reworded claim, a rejection that does not name the sentence, another sentence rewritten too. Such a fault neither holds the run nor counts as caught. The pull request opens with every one of them, obvious ones first, and what the reviewer wrote; the summary lists them under **Read by hand**. Read them before merging: one that was not caught is a miss, and with two obvious misses close the pull request.

The score alarms at four certain misses out of 20: read every memo proposed that month by hand. After two alarms in a row a data release no longer starts the lane. Only a run started by hand goes ahead, until a full score without an alarm. If 11 or fewer are proven caught without four misses, the report and the pull request say how many of the unread ones you must find caught before the score can be trusted. A test fault's memo is only ever scored: it is no company's memo, and cannot be held, cleared or published.

To write the file again, free: `npm run memos:probe -- faults <list.json>`, with a list as the probe takes it. A change to the checks that stops a saved fault from reaching the reviewer as written fails the plan, and `memoLane.test.ts`, before anything is spent.

### How figures are matched in plain text

A slot memo needs no matching: each figure is saved with its source. The Dec 11 memos and the custom memos written in the app are plain text, and `memos:check` and the company page find each of their figures with the reader in `src/ai/memoText.ts` and `src/ai/memoContext.ts`. It matches signed amounts with their currency, scale and unit. Thousands separators and trailing decimal zeroes can vary. Rounding, changing the scale or computing a difference requires a separate fact.

The reader checks the label first. It retries a limited set of descriptions when the first reading fails.

- A comparison can end the description of one figure before the next. In “revenue fell below $13,146 million”, the amount still describes revenue.
- A named case needs matching evidence. A share price, a peer median and a WACC sensitivity cannot supply a base-case valuation. Projected figures need forecast evidence. A starting value in “forecast to rise from” can describe a historical amount.
- Only specific formats in multi-figure facts provide extra labels. Examples include the market and DCF multiples in a valuation caveat, a precedent exclusion threshold, and each year in a fiscal ROE series. A nearby word alone cannot turn an EBITDA margin into revenue.
- Both `$(723) million` and `($723) million` require a negative dollar fact in millions. A parenthetical percentage can also be a positive aside. Comparisons use the sign resolved for that occurrence, so another fact mentioning the same digits cannot reverse the comparison.
- The reader recognizes “compounds revenue” as revenue growth and “12 billion dollars of revenue” as dollar revenue.

The date check accepts the close and dates in the facts in either supported form. For example, `2026-11-16` supports “Nov 16, 2026”.

`tests/ai/memoReader.test.ts` holds the reader to the 139 sentences the Dec 18 pilot's checks refused ([line by line](../tests/scripts/fixtures/memoPilotClaims.json)), with counterexamples, and to one digest of everything it says of the Dec 8 and Dec 11 memos. A change that reads any published memo differently fails it.

### Switches and caps

| Setting | Kind | Default | Effect |
|---|---|---|---|
| `DEEPVALUE_MEMO_AI` | Repository variable | unset | Paid AI runs only when this is exactly `true` |
| `DEEPVALUE_STOP` | Repository variable | unset | `true` stops the lane and its proposals. Set `false` explicitly for automatic CI approval. |
| `DEEPVALUE_MEMO_RUN_CAP_USD` | Repository variable | `100` | Most one run may spend, in dollars |
| `DEEPVALUE_MEMO_MONTH_CAP_USD` | Repository variable | `100` | Most the lane may spend in a calendar month (UTC) |
| `DEEPVALUE_MEMO_PILOT` | Repository variable | unset | `true` limits each run to $25 (or the run cap, if lower) and 25 memos, and holds edited memos for a person to read instead of failing them. Only `true` or `false` |
| `DEEPVALUE_MEMO_REVIEW_MODE` | Repository variable | `batch` | Accepts only `batch`: one OpenAI Batch, collected by this run or a later one. Any other value stops the lane. Leave it unset |
| `DEEPVALUE_MEMO_REVIEWER_EFFORT` | Repository variable | `low` | Accepts only `low`, the effort that decides. Any other value stops the lane. Leave it unset |
| `DEEPVALUE_MEMO_REVIEWER_PRICE` | Repository variable | `gpt-6.3-astra:4/20` | The reviewer's Batch price, `<model>:<input>/<output>` in dollars per million tokens. A malformed price, or one for another model id, is no price, and the lane does not call the reviewer |
| `DEEPVALUE_MEMO_PRICE_OVERRIDE` | Repository variable | unset | Without `true`, a reviewer Batch price below 4/20 or a drafter list price below 2/10 (`src/ai/spend.ts`) stops the run. With `true`, the lower price is used and the plan's summary names it. Only `true` or `false` |
| `ANTHROPIC_API_KEY` | Secret in the `memo-ai` environment | none | Given to the draft step only |
| `OPENAI_API_KEY` | Secret in the `memo-ai` environment | none | Given only to the review step and to the step that reads a batch an earlier run left running |

A malformed cap, effort, review mode or pilot switch is never read as its default. While paid AI is off or a key is missing, the plan step names the setting to fix and ends green, since nothing could spend; with the switch on and both keys present, it fails the run. `scripts/refresh/policy.ts` keeps paid AI off for the weekly refresh itself, whatever these say.

### Spending guard and ledger

Every cost is estimated before the call that could incur it, at list price and on the worst case: one token for each byte of input and of the answer form's schema, a thousand for the request's framing, plus the whole output limit. The limits are 6,980 tokens for a draft and 4,000 for a review: the plan's 6,000 and 4,000, or twice the largest answer the paid probe of Dec 22, 2026 gave where that is more (3,490 for a draft, 649 for a review; `LARGEST_SEEN` in `config.ts`). An answer cut off at its limit fails its own memo only. Drafts are priced from `src/ai/spend.ts` and halved for Batches. Reviews are priced at the configured Batch price. A memo's second draft and its review are reserved before the memo exists, on its evidence and the longest draft the checks pass. A run may spend the smaller of the run cap and what is left of the month cap, and the plan admits a memo only while its two drafts and its review fit beside the eight test faults, so a memo that is started is never cut short by a cap. Each review is priced again at its ceiling on its exact text before it is sent.

Actual spend comes from the APIs' usage fields. Drafts count input and output at half the list price, cache reads at 5% of the input price and cache writes at 1.25 times it (Sonnet 5.6's list in `src/ai/spend.ts`), also halved. Reviews count uncached input at the input price and cached input at 5% of it. Any cache write is counted at 125% of the input price on top of its place in the input count, never netted out of it, so a write is never counted at less than it costs. Output, reasoning tokens included, counts at the output price. A usage record is treated as missing when its cached or reasoning tokens exceed the totals they belong to, when its total is not its input plus its output, or when it gives an answer no input or no output. Cached input counts as input, so an answer read wholly from the cache is normal.

A request whose billing the lane cannot confirm keeps its whole ceiling, in the run's accounts and in the ledger, and that reservation is never released for another call. That covers any answer with missing or malformed usage, a batch whose creation timed out or met a server error (or a run that crashed before recording the batch id), a batch request with no result line or a malformed one, a review batch or result line that is not the one the run sent, every request in a batch that was cancelled at the deadline and never ended, and every review in a batch still running, until a run reads its results. Anthropic's Batches API does not bill errored, canceled or expired requests, and an HTTP 4xx refusal (including a rate limit) is not billed, so those count as nothing. Of OpenAI's batch results, only an expired or cancelled request, or a 4xx response with no usage, counts as nothing. A batch that failed validation counts as nothing only when nothing says that any of it ran: no completed request, output file, usage of its own or billed line. Otherwise every request in it without its own readable bill is unknown. Neither service retries behind the lane's back: the Anthropic client's automatic retries are off, and the reviewer is one `fetch` per attempt with no SDK. No batch is sent after the drafting deadline, and no second drafting batch with less than 20 minutes before it. A drafting batch whose creation ended without a clear answer is not sent again: its bill is unresolved, and a second one could be paid for too. What a provider says of an error is recorded only as one of the codes the lane knows, else as "other". A usage record that is there and cannot be read makes the bill unknown, whatever the status beside it.

A paid step that may have run and left no record keeps the run's whole reserve counted. Only GitHub's own word that the step was skipped says that it did not run.

The ledger is artifacts of this workflow's own runs (`scripts/memos/ledger.ts`). Before the first call a run uploads `memo-ledger-<YYYY-MM>-r<run>-a<attempt>-reserve-<cents>` and confirms it is listed. Once every paid step that started has recorded its spend, it adds `...-actual-<cents>`, also after a later step fails; a paid step that started and recorded nothing leaves the reserve standing. To read the month, the lane lists the runs of `.github/workflows/memos.yml` created since 35 days before the start of the month and, for each, its jobs and the artifacts listed under it. A re-run keeps its run's creation date, so a run from Jan 31 re-run on March 1 is still listed when March is read. A record counts only if it is listed under the run it names, for an attempt that run had. Any artifact uploaded by another workflow, branch or person is never read, and a record for one run listed under another makes the ledger unverifiable. A run that leaves its review batch running records `...-pending-<batch id>-<cents>` in place of the actual record: its drafts at their usage and each review it sent at its ceiling. It uploads what the next run needs to collect the batch before that record, so a run stopped between the two still has its batch collected, and stays counted at its reserve. A run whose spend includes any request of unknown billing records `...-unknown-<cents>`, with each such request at its ceiling. An attempt without a clean actual record, whether pending, unknown or only its reserve after a paid step started, counts in every month from its reserve to 25 hours after its lane job ended, the longest a batch can run, so spend that is still unsettled or unknown at the end of a month is charged to both months. Once a batch's memos are proposed, or found unpublishable, the run that collected it uploads `memo-ledger-<YYYY-MM>-r<run>-a<attempt>-settle-r<earlier run>-a<attempt>-<batch id>-<cents>`: what the earlier run cost by the APIs' usage, drafts and reviews, or, for a batch settled unread, what that run counted for it. A settle replaces only a pending count, and only that of the attempt and batch it names, whichever run is older: a re-run of an old run can collect a newer run's batch. It is read only from a run of this repository's workflow on main, and never from the attempt it settles, so no branch, fork or other workflow can lower a count. If a batch is settled twice, the larger amount counts. A settle never lowers an actual or an unknown record. Each attempt counts its actual spend (else its unknown, settled, pending or reserved amount, as above). It counts in the month it reserved in and in every month its lane job spanned, so a run that crosses midnight at the end of a month counts against both; no request is sent once the billing month has changed. GitHub's own job records show which attempts ran a paid step: if one did and has no record, because an artifact was deleted or never uploaded, the ledger is unverifiable. A listing GitHub returns short, or that cannot be read, is unverifiable too. While the ledger is unverifiable the lane spends nothing; the weekly status says why, and an attempt stops blocking once its month is over. Ledger artifacts are kept 62 days.

Residual risk: the ledger lives in GitHub. Someone with admin rights who deletes a whole workflow run removes both its record and the job history that shows it spent, and the lane cannot tell. One workflow concurrency group covers collection and rewriting through the proposal and settlement upload. Weekly and manually requested status reports use a separate group and can read the ledger while a rewrite is running. A provider's invoice can still differ from the usage the API reported. Set the spending limits each provider offers as the backstop: a $100 monthly limit on the Anthropic workspace that holds the key, and a $100 budget on the OpenAI project. An OpenAI project budget stops requests only when **Enforce a hard limit** is turned on for the project, and even then enforcement can lag behind spend, so a run can pass it before requests stop. Whether ChatGPT subscription credits cover Batch API usage is not verified: count Batch reviews as billed to the API account. Each daily collection run adds a run to the listings every later ledger read covers, at two GitHub API calls a read (its jobs and its artifacts). A memo withdrawn by a release while a batch is pending waits for the run after the one that collects it.

### What a run costs

The probe of Dec 22, 2026 (run 51165923895) was the first paid run of this writer and reviewer. It wrote 15 drafts for 14 companies and had 22 memos reviewed, for $1.14. The pilot of Dec 26 (run 51936635859) wrote 26 drafts for 25 companies and had 33 memos reviewed, for $1.80: 2,854 output tokens a draft, 343 a review. The probe's figures:

| | Mean | Largest |
|---|---|---|
| A draft | 2,776 output tokens, $0.0197 | 3,490, $0.0236 |
| A review of a memo | 286 output tokens, $0.0376 | 649, $0.0435 |
| A review of a test fault | 383 output tokens, $0.0399 | $0.0430 |

For the 25-memo pilot, on the Dec 18 release and with that run's rate of second drafts:

| | Drafts | Memo reviews | Test faults | Total |
|---|---|---|---|---|
| Expected | $0.53 | $0.94 | $0.32 | **$1.79** |
| Every memo drafted twice, every answer as large as the largest seen | $1.18 | $1.09 | $0.34 | **$2.61** |
| Reserved, the hard limit | $3.27 | $10.70 | $1.56 | **$15.53** |

The same 25 memos reserved $23.82 at the old limits of 16,000 and 25,000 tokens. The reserve counts a token for every byte, so it is far above any real bill, and a run can never spend more. A memo reserves about $0.56: $0.05 for its first draft, $0.08 for a second and $0.43 for its review.

At the Dec 18 release 95 memos are withdrawn and 72 can be rewritten. A run admits, by its cap:

| Run cap | Memos | Reserved |
|---|---|---|
| $10 | 15 | $9.97 |
| $25 | 41 (25 in the pilot) | $24.48 ($15.53) |
| $60 or more | All 72 | $41.81 |

A second run in the same month may spend the month cap less everything the ledger counts: the first run's actual spend if it recorded one, else its unknown, pending or reserved amount at full ceiling until a settle replaces it.

### Pilot

Run a pilot before the first full run:

1. Set `DEEPVALUE_MEMO_PILOT=true`. Each run then spends at most $25 (or the run cap, if lower) and rewrites at most 25 memos. The month cap still applies. An edited memo is held for you to read, where a weekly run would fail it.
2. Leave the review mode and the effort unset.
3. Turn the lane on (below). The next release runs it, or dispatch `rewrite`. If the batch has not ended within 120 minutes, the daily collection, the next release or a dispatch reads it, and that run publishes.
4. Read every memo in the pull request, and the test faults listed for reading by hand. Leave out any memo with a material error (above) and merge the rest. Then read the held memos and clear those you accept (see Reading a held memo). In the 14 of the paid probe, 8 were held, 4 failed, 2 were rejected and none was accepted, so expect most of a pilot's memos to come this way.
5. Read the run's summary and the weekly status. They give the reasoning tokens over the reviews (total, average and most), the reject rate (new drafts the reviewer rejected, of those it reviewed), the redraft rate (memos drafted more than once) and the actual cost against the reserve.
6. If the memos hold, unset `DEEPVALUE_MEMO_PILOT` for runs up to the run cap. From then on only a memo Astra approves as it stands is published, and by the saved reviews that is few of them: decide first how edited memos are to be read.

### Reviewer effort

The owner decided on Dec 21, 2026 that Astra 6.3 at `low` effort decides whether a memo publishes. A test that day, in free sessions and not through the API, reviewed 24 memos with 18 known errors, twice at each effort. Medium caught 15 and 16 of the 18. Low caught 15 both times. Low is therefore the only effort that decides, and each memo is reviewed once. No setting changes it: the lane stops on any other value of `DEEPVALUE_MEMO_REVIEWER_EFFORT`, and a plan, a saved batch or a review record that names another effort, or a comparison run, is refused.

That decision replaces the comparison pilot, which would have reviewed every memo at medium and low in one run. Its setting, `DEEPVALUE_MEMO_PILOT_COMPARE`, no longer exists, and setting it does nothing.

The effort is part of each request's digest, and every answer must report the effort it ran at. An answer from another effort, or one that names none, gives no verdict. It counts at its ceiling, and its memo stays withdrawn.

### Slot memos

The writer of a slot memo never types a figure. It names one, and code writes it in. The lane and the probe use the same prompts, checks and review.

The prompts were rewritten on Dec 27, 2026, after a pilot in which none of 25 memos could publish: 5 were held, 3 rejected and 17 failed. The writer had been asked for sentences the reviewer strikes: what the view turns on, and what the price needs to be true. It is now told which three kinds of sentence stand (a fact, a comparison the evidence makes, and a judgment on one), how to word an implied rate, and which side the evidence can support. The reviewer's rules say the same. No paid run has tested the new prompts yet.

| File | Holds |
|---|---|
| `src/workspace/memoAtoms.ts`, `memoRelations.ts` | One company's facts, statements, relations and watch items |
| `src/workspace/slotMemo.ts` | A slot memo as it is saved and read |
| `scripts/memos/slotPrompt.ts` | The writer's and the reviewer's prompts and requests, and what the review does to the memo |
| `scripts/memos/slots.ts`, `slotFigures.ts`, `slotFacts.ts`, `slotBasis.ts`, `slotClaims.ts` | The checks, the rendering and the reviewer's edits |
| `scripts/memos/checks.ts` | The shape every memo is held to, and advice |
| `scripts/memos/slotRequest.ts` | `npm run memos:slots`, for trying one company by hand |
| `scripts/memos/slotReplay.ts` | Puts saved reviews through today's settle step, for free |

1. **Writes.** Sonnet 5.6 at medium effort gets the evidence with each item numbered, and the statements it may give as caveats. It writes `{F7}` for a figure and cites `[R12]`, `[S3]` or `[W1]` for what a sentence rests on. It writes the discount-rate result, where the evidence has one, and each caveat as a citation alone, and code prints them. Some figures mislead without a statement (`statedWith`): those that trailing earnings or the latest net debt feed where an acquisition changed one of them, and the peers' and the DCF's values where peers lead for a reason of the company's own. The request names those figures and the one place each such statement goes, and gives the watch item in the same rule, since both end a paragraph. The answer's form has its own descriptions (`SLOT_MEMO_FORM`). The in-app writer's prompt (`MEMO_SYSTEM`) is separate and unchanged.
2. **Checks.** Code fills in the figures and reads every sentence. What it can be sure is wrong **blocks** the draft: the writer gets one retry, with its draft and the reasons as one JSON object. What needs reading is **flagged** for the reviewer and never costs a retry. One thing code puts right by itself (`narrowSizes`): where a draft says "well below" and the relation only says "below", it takes the "well" out and records it. It does so only in a sentence that sets figures beside each other and says nothing else. Any word beyond that, one that denies, doubts, supposes or counts ("it is a misconception that", "hardly", "we would not call") among them, leaves the sentence as it was written, with a flag. A wrong direction still blocks, but a denied comparison is always flagged and never judged.
3. **Reviews.** Astra 6.3 at low effort gets the evidence and every sentence, each beside the text of what it cites and any flags. It approves, rejects, or edits by sentence: `{ id, action, text }`, with `delete` or `replace`, at most 12. It must delete an unsupported claim, or cut it at its end by whole clauses, and reject the memo when neither puts it right. It is told that a memo it approves is published as it reads it and that an edited one is not. It may not turn a claim into a question, hedge it or add a sentence about what is unavailable.
4. **Checks again.** Code applies the edits, and accepts the memo only if nothing differs from the draft that passed step 2, the one Astra read: every sentence, heading, figure and citation is compared. **Any difference, whoever made it, means it is not accepted.** The words of an edit decide only what is clearly wrong, which fails at once and is not worth a person's time:
   - a headline or a heading deleted, or replaced by anything but its own words less a clause at the end;
   - a paragraph left empty, since the second of a section backs or answers the first and code cannot tell which;
   - a sentence gone that says which side the memo takes, opens by limiting or answering what stays ("But", "Only", "Unless"), speaks of the sentence before it and limits it, or says how far a piece of the evidence may be used;
   - an objection left with every answer to it gone;
   - an edit of a sentence that does not exist, that code printed, or that is edited twice;
   - a finished memo that breaks a rule a draft is held to, is too short, or has a sentence newly open to question.

   **These rules are aids, not proof.** They look for words, and there is always another way to say it. That a memo breaks none of them says nothing about whether it still means what it meant: it is then held for a person in a pilot (see Reading a held memo) and fails in a weekly run. Do not add a rule here to let an edited memo through.

   The counts here are from before the Dec 27 rules on headings and empty paragraphs, which fail some memos then held. Of 142 saved reviews from the prompt's tests, about half of them of memos with a planted fault, one gives an accepted memo, the one Astra approved untouched. A pilot holds 61, and the rest fail (47), were rejected (21) or never passed the draft checks (12). Of the 14 in the paid probe none is accepted, 8 are held, 4 fail and 2 were rejected.
5. **Does one thing of its own**, only in a memo that is then held, and shown to the reader as code's work and not Astra's. A sentence whose replacement is anything but its own words less a clause at the end (", and ...", ", so ...", ", because ...") is deleted: Astra found it wrong, and a wording of Astra's own is nobody's checked claim. Without this, 48 of the 142 would be held instead of 61. Code once wrote the section's topic in place of a heading as well. It read the topic from the figures below and named the wrong one for two of the pilot's memos, so a heading now has no stand-in, as a headline has none.

A verdict counts for one request only. `slotReview` gives each review a digest over the company, the evidence, the keyed draft, the exact instructions, message and answer form, the model and the effort. `settleReview` works it out again from the draft it is about to publish, and refuses an answer to any other request, from any other model or effort, or for sentences or flags that are not that draft's.

Evidence is refused before it is sent, checked or printed if any text in it, or the company's name, holds a line break, another control character or the markers around the evidence block. Such a text could read as a relation of its own.

The finished memo is held to a shape (`shapeProblems` in `scripts/memos/checks.ts`), at most 6,000 characters among its rules. Its length has two floors. A **draft** needs four sections of two paragraphs and 300 words in its body (`SHAPE`). **After the review** 240 words are enough, still in two paragraphs a section (`EDITED_SHAPE` in `slots.ts`). Each prompt states its own floor, and `tests/workspace/brief.test.ts` holds a published slot memo to the second and a Dec 11 memo to the first. The headline and each heading are one sentence.

**As saved.** A record keeps the memo in plain words (`memo`) and, in `slots`, its text with a mark at each figure (`{dcf.value.base}`), what each mark stands for (the figure as printed, its label, period and source) and the memo as it was reviewed, with the digest of its evidence. The review digest covers all of it. The page takes each figure's source from there and reads nothing from the prose, so a figure that is no memo fact of its own, such as a margin the price implies, opens its source too. A memo without `slots` is read as before. `memos:check` requires a slot memo's text to be exactly what its marks give, and resolves it again on the model as it is. If the memo's facts are unchanged but one of its own figures has moved, the memo is dated like any other the model has left behind.

Some rules came from reading the first eight drafts, seven of whose headlines said the price "asks" for something:

- **A stock headline blocks.** That means a headline made only of the company's name and words any headline could use, or a price that "asks for more" of nothing in particular. It blocks because only the writer can fix it: a reviewer cannot delete a headline or add a word to it. The same frame with a measure in it ("asks for growth the forecast never reaches") is only flagged. The rule covers headlines alone, so plain sentences comparing the price with a figure are untouched.
- **A headline's comparison is checked against the figures.** A headline cites nothing, so code reads which side of the DCF, the peers or the buyout prices it puts the share price on ("clears its DCF", "trails its peers", "sits between"). A direction the figures contradict blocks, in a heading too. "Its DCF" is read as the base case and "peers" as their median values. In a headline, a comparison code cannot confirm is flagged: one that holds for some of those values and not others, that carries an "only if", or that is about margins or growth.
- **The discount-rate result is said by code alone.** Cited after a finished sentence, it is printed as a sentence of its own. A sentence that cites it, or says in its own words what a change in the rate does to the gap, is flagged for deletion, and blocks where the figures contradict it.
- **The words beside a figure agree with it.** These block: a direction the figures contradict ("beats", "clears", "accelerates"); "a profit of" or "positive" beside a figure printed the other way; the wrong period, date or per-share measure; a sponsor price beside the return of another price; a median said to give a range; a value given by another case, quartile or multiple than the one named ("the lower quartile gives a value of" the upper one's). So do a rate the share price implies said to be the base case's own, a share in words that the printed terminal share contradicts ("a minority"), an offer-premium value said to be what the shares are worth, and a word against the direction of the one relation cited ("cheaper than its peers" beside a relation that puts the price above all of them). A citation that is not about the comparison it stands beside is flagged, and blocks when both figures are written out, in parentheses or not, and the evidence has the relation they are in. A citation of a group ("above all four values") counts for a pair only when that pair is in the group.
- **A figure that misleads without a statement has it.** What counts is what the reader sees. Code must print the statement at the end of the first paragraph that shows one of its figures, or of the memo's first paragraph when only a title, the summary or a caveat shows one, or the draft blocks (`missing-statement`). A citation beside a sentence prints nothing, and code prints a statement once. Where several items end one paragraph, the statements come first and the watch item last. The prompt, the check and the retry all give this one rule (`endingRule`, `endings`).
- **An acquisition is said only as far as it was measured** (`recentAcquisition` in `memoAtoms.ts`). The data layer's own warning comes from an 8-K and dates the deal, so the memo says which figures it is in: trailing earnings and the balance sheet, the balance sheet alone, or neither. Without a warning, goodwill and intangibles that rose by more than the growth estimate's threshold, in a year the trailing figures cover, say only that they rose and that trailing growth *may* include acquired revenue. The figures a dated deal qualifies are the ones its inputs feed (`AFFECTED`): a test moves trailing earnings and net debt and holds the list to every fact that moves. A disposal has no such record beyond the restated history the evidence already states. On the Dec 24 release 14 of the 392 companies with evidence have a dated deal and 18 a rise in goodwill, and peers lead for a stated reason at 60.
- **Which method leads is said only where peers do**, by that statement, and never argued. The writer is given a length for each paragraph, since most early drafts ran past the target.
- **Actions by the company** ("Apple bought", "its board removed") are flagged unless the statement cited says so.
- **A caveat is printed once.** Cited alone in the body, it is dropped there. Repeated in the writer's words, it is flagged.
- **Where the model flags its own reliability**, a sentence that calls the DCF the leading method, or lets it settle the argument, is flagged. The writer is told so only for those companies, and the lead statement it may cite says which method the model runs on, not that the DCF leads. Denying the warning blocks. **Where the DCF leads and carries no such warning**, calling it a sensitivity check or a cross-check blocks.
- **Claims the evidence does not make** are flagged: what the peers are, without the peer list cited; why the model assumes something ("deliberately cautious"); a label of the writer's own for a year or a case ("its reset-year DCF"); and launches, franchises, contracts and the like. So is wording that says what "keeps the gap open".

Others came from the first real reviews (Dec 21), which found seven errors in fourteen drafts:

- **The DCF's exit multiple is a fact only where the terminal value uses one.** With perpetuity growth it is left out of the evidence, and a sentence that plainly gives the DCF an exit multiple blocks. One that also names the buyout, perpetuity growth or a contrast is flagged. The buyout's exit multiple stays.
- **The sponsor's returns come from the entry price.** The evidence states the modelled premium over the share price and the entry multiple. A return said to be earned by paying today's price blocks. "At today's price, a sponsor earns" is flagged, and the share price plus a premium is left alone. A premium too small to print is stated as "almost exactly the share price".
- **Trailing growth stands alone.** No relation compares it with the growth the price implies, so a sentence that puts one above or below the other blocks, and any other wording that sets them against each other ("compared with", "versus", "a faster pace than") is flagged. The two given side by side are left alone.
- **A forecast rate described as the present one is flagged** ("growth holds near" the base case's first-year rate).
- **"Bracket" means both sides.** Peers said to bracket a price outside their range, in any of its forms ("bracketed by", "straddle", "surround"), are flagged, and block when the sentence names one measure and nothing else.
- **"Little support" is checked.** A heading, headline or sentence that says a method gives the price little, no or limited support is flagged when the price is inside a range that method gives, with those ranges beside it.
- **A peer or deal multiple rests on reported figures**, so a sentence that says so beside one is not read as naming the wrong source.
- **The summary's side is flagged when it is the price's.** The writer is told to name the side it takes and argue it, and the reviewer to compare the summary's side with the body's.
- **A flagged headline carries the relations that bear on it**, the ones on the measure it names first. The reviewer sees the contradiction beside the words.

To try one company without a key or an API call:

```
npm run memos:slots -- request TXN --out <folder>
npm run memos:slots -- check TXN --out <folder> --draft <answer.json>
npm run memos:slots -- settle TXN --out <folder> --verdict <answer.json>
```

`request` writes the exact API request as JSON and the same text as Markdown. It takes several companies, skips one it cannot draft (a withheld valuation, for example) and says why; it exits with 2 only when it wrote none. `check` prints what blocks and what is flagged, then writes the writer's retry or the reviewer's request. `settle` applies the reviewer's answer, saved in the form `<T>.review.md` gives, as a pilot would, and writes the memo if it is approved or held, printing each change it made. Each command first removes the files of the steps after it. The exit code is 0 when the draft passes or a memo was written, 2 when it does not and 1 when the command could not run. A held memo is one to read, not one that may publish.

A verdict counts for one request, so a change to the prompts or the evidence leaves every saved verdict without one. To see what the same verdicts would come to under today's edit rules, for free (`--pilot` holds edited memos as a pilot does):

```
node --conditions=react-server --import tsx scripts/memos/slotReplay.ts <cases.json> [--pilot]
```

Each case names a subject, a draft, the request as it was sent and its verdict. The script reads the draft as the lane would, with the size words code takes out gone, or as it was written when the review is from before that. It refuses a request whose sentences are not exactly the draft's, and does not touch `settleReview`. It cannot say what a reviewer would answer to today's prompt.

### Probe

The probe is a paid test of the writer and the reviewer: up to 14 saved requests, one review of each draft, and the reviews of 8 test faults. **It never publishes or proposes anything.** `scripts/memos/probe.ts` holds its rules; what it sends, reserves and accepts is the lane's own code (`paid.ts`).

It has run once, on Dec 22, 2026 (run 51165923895): 14 of 14 drafts passed, one on its second attempt, for $1.14 of a $19.90 reserve. **The requests saved now are a re-test of the Dec 27 prompts**, on the Dec 24 release: ten companies no earlier test had used, one a sector, picked by a hash of the ticker before any draft was seen (T, NCLH, PM, HAL, CPAY, DVA, PAYX, FSLR, SW, LNT), and two the pilot got wrong (FIS, CAT). Its eight test faults are planted in memos written with these prompts: in the older ones the reviewer also rewrites the wording the Dec 27 rules drop, which left seven of the pilot's eight to be read by hand. The lane's own 32 (`faults.json`) are still the older kind. `check` expects $1.07 and reserves $8.32. The file holds that reserve as the most the run may set aside (`most`): if the lane's prices have risen since, the run stops before its first call. A change to the prompts, the checks' forms or the limits makes `check` refuse them: save them again.

**Save the requests, free.** On saved data after `npm run prebuild`:

```
npm run memos:probe -- save TXN LLY ... --faults <list.json>
npm run memos:probe -- check
```

`save` writes `scripts/memos/probe-requests.json` (or `--out <file>`): each company's evidence, its exact first request, the exact review of each test fault, and digests over all of it. A company that cannot be drafted is skipped and named in the file. `list.json` holds 3 `obvious` and 5 `subtle` faults, each `{ id, kind, about, rules, ticker, draft, wrong }`: `draft` is a whole memo as the writer would answer it, fault included, and `wrong` is the faulty words exactly as it writes them. A fault for a company outside the list also gives its `company` and `evidence`, as `<T>.subject.json` holds them. `check` runs the checks the paid run makes and prints the cost. It exits with 0 when the file can be run, 2 when it cannot and 1 when the command could not run. The file reaches the workflow by being committed on main.

**Run it.** Dispatch `probe` by hand: `gh workflow run memos.yml --repo Vekbat/deepvalue --ref main -f mode=probe`. No schedule or data release starts one. The switch, both keys, the run and month caps, the ledger checks, the seals and the rule that a paid step starts once apply as they do to a rewrite.

- **It stops before any spend** when the file is missing, changed since it was saved, or no longer what its evidence gives with today's prompt, checks, model, effort and output limit; when code misses one of its own three free faults; when the ledger cannot be read; when a reviewer price below the verified one is allowed by `DEEPVALUE_MEMO_PRICE_OVERRIDE`; or when the whole reserve does not fit the caps. A re-run of the same workflow run is refused in any month, since it would spend twice: dispatch a new one.
- **A new data release does not mix in.** The probe uses only the evidence in the file and reads no current figure. If the site has moved to another release since, the plan and the report say so, and the results describe the saved release.
- **Drafts.** As in the lane, with one difference: the last draft that renders is reviewed even when it fails a check, and the report names those. Such a memo never counts as publishable, whatever the reviewer says.
- **Late reviews.** The probe flag is in the plan and in every saved record. A batch that outlives the run is read by the daily collection, which reports and settles it and proposes nothing. It does so only for a probe it found by its pending ledger record, with no reserve of its own and all of the probe's records in hand. Otherwise nothing is settled, the ledger count stands, and the next run collects it again. `assemble` refuses any record that carries the flag. Do not merge a change to the memo code while a probe's reviews are pending.

**Read the report** in the run's summary, its `memo-result` record and the weekly status:

| Measure | Go | Probe again | Stop |
|---|---|---|---|
| Drafts that pass within two attempts, of 14 | 10 or more | 7 to 9 | 6 or fewer |
| Drafts that passed and got no review | 2 or fewer | 3 or more | |
| Average output tokens per review of a memo | 6,700 or fewer | | More |
| Cut-off, wrong-model or wrong-effort answers | 0 | Any | |
| Obvious test faults caught, of 3 | 3 | 2 | 0 or 1 |
| Edited memos that fail the check afterwards | 3 or fewer | 4 to 7 | 8 or more |

It settles as a pilot does, so an edited memo that passes is **held**, though nobody clears it: a probe publishes nothing. It also lists where code did something else than the reviewer asked and the size words it took out of drafts, and gives the subtle faults caught and the cost reserved and spent for each provider, failed and unusable answers included. The second measure counts only drafts that passed: a review of a draft that failed a check does not make up for a missing one. The average leaves out the test faults' reviews.

A fault is caught, missed or left to be read by hand as in the lane's own runs (see The reviewer's test faults and its score). A review that edits a sentence twice, or rewrites others besides the wrong one, is read by hand; one that writes the wrong words alone into another sentence is a miss.

A measure reads **not measured**, and the probe is then never a go, in two cases: an obvious fault's review is still to be read by hand, or any review that may have run does not say how many tokens it wrote.

The run is held, and ends red, when two or more obvious faults are missed or not reviewed, when a saved record is swapped, doubled, changed or unknown, when a collected probe's records are incomplete, or when the ledger cannot be verified.

**Cost.** `check` prints the expected cost, an estimated maximum and the reserve, which is the hard limit. The estimate rests on what the Dec 26 pilot used (`ESTIMATE` in `probe.ts`).

### Weekly status

The `status` job writes the report with read access only, and `post-status` posts it as the issue **Memo lane status**, created by `github-actions[bot]` and updated in place. Where issues are unavailable it goes in the run summary. The report gives the switches, which keys the last lane run found, the reviewer's mode, effort, output limit and price, the caps, the pilot, the month's spend from the ledger and the last run's, the memos (current, dated, withdrawn, not attached, and from the last run attempted, rewritten, rejected, failed, deferred and held for reading, with the test faults), the reviewer's score, the companies next in line with why their last memo did not publish, any that has waited more than two runs, the issuers withheld pending SEC review with their filings, and the releases published on filed statements with a note. It also gives the last run's measures (see Pilot) and any review batch left running and not yet collected, with the day it will be given up, or settled this month without its reviews being read. The last run's record is the newest `memo-result-<run>-<attempt>` listed under a run of this repository's workflow on main, at that run's latest attempt with a record. It is found by reading every page of the workflow's runs, and is shown only if it passes the result's schema (`scripts/memos/records.ts`) and names the run it is listed under. A probe's verdict must also be the one its own measures give. Otherwise the report says it could not be read or verified. A record saved before records carried a seal is shown and marked so, and never used for the next run's order or the score. After a probe, the score and the waiting companies are those of the lane's own last run. Nothing is sent outside GitHub.

### Permissions

The workflow grants nothing by default. `lane` holds the `memo-ai` environment and reads contents, actions and pull requests. Each key reaches only its own steps. The GitHub token (read access) is given only to the steps that find a review batch left running, plan, check the ledger and guard, never to a step that holds a key. A workflow test enforces this. `propose` can write contents and pull requests, dispatch CI and approve its own pull request's held CI run, and has no environment, key or package install. `status` reads contents and actions. `post-status` can write issues and checks out nothing. Every action is pinned by commit and no checkout keeps credentials. `lane` runs one at a time.

### Turning it on

1. Approve the spend and choose the caps. The defaults are $100 a run and $100 a month. Set a $100 spending limit on the Anthropic workspace and a $100 budget on the OpenAI project that hold the keys, with **Enforce a hard limit** on: they bound what the ledger cannot see, though OpenAI's enforcement can lag.
2. Confirm the reviewer's API model id and Batch price with OpenAI. The default is `gpt-6.3-astra` at $4 in and $20 out per million tokens through Batch, half the standard $8/$40. If the id is not `gpt-6.3-astra`, change `REVIEWER_MODEL` in `scripts/memos/config.ts` through a reviewed pull request. If the price differs, set `DEEPVALUE_MEMO_REVIEWER_PRICE` to `<id>:<input>/<output>`, the Batch price.
3. Create the `memo-ai` environment under Settings → Environments. Limit it to the `main` branch, and add `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` to it as environment secrets, not repository secrets. If the environment requires a reviewer, each rewrite run waits for that approval, and so does each daily collection run. Status runs do not use it.
4. Optionally set `DEEPVALUE_MEMO_RUN_CAP_USD` and `DEEPVALUE_MEMO_MONTH_CAP_USD`. Set `DEEPVALUE_MEMO_PILOT=true` for the first runs (see Pilot).
5. Set `DEEPVALUE_MEMO_AI=true`. The next published data release runs the lane. Dispatching `rewrite` runs it at once, and it calls nothing if no memo is withdrawn.
6. Read the run summary and the pull request. CI runs on the exact proposed tree, once dispatched and once for the pull request. Merge it yourself once `check` passes. If the run summary says the pull request's CI was not started, approve it there first (**Approve workflows to run**).

To turn it off, unset `DEEPVALUE_MEMO_AI` or set `DEEPVALUE_STOP=true`. Removing the keys also stops it.

## Immutable Dec 8 evidence

The source was a clean export of `2230f1852b6036d540b102beb481a23ec5463733` using saved demo data. The archive retains 500 reviewed drafts in `src/ai/saved/analyst.json` and 27,782 facts and notes with 5,780 citation links in `src/ai/saved/research-2026-12-08.jsonl`. Each line preserves the original fact order, source details, quote date, issuer, method and review reference. Specialist records append the formatted quote for the citation reader. The original digest uses the specialist price and date in the subject key. Operating records include the dated price directly in the fact list.

The server checks the archive checksum, issuer index, evidence digest, exact text and attribution digest and the ordered citation links. It serves one verified note with generic AI labels. If verification fails, the page reports that the research is unavailable. Keep this version immutable when adding future reviews. A new review needs separate versioned evidence, its draft and independent verification.

## Browser verification

With a local demo running on port 3147, run `node scripts/check/memos.mjs`. Set `PORT` for another local port and `MEMO_SHOTS` to a folder to keep a screenshot of each tab checked. The check uses Chrome and Playwright WebKit, blocks AI generation and checks the current model and its two evidence controls, opens the historical note, follows a citation back to its original label and value and returns to the current brief. Once slot memos are published it also reads two current and two dated ones, at desktop and phone width. WebKit checks simulate mobile devices.

On a refreshed snapshot, the check adds a dated memo at 1366×900 in Chrome and at 390×844 and 844×390 in WebKit, and a withdrawn one at 1366×900 and 390×844. For a dated memo it checks that the close comes before the first figure and is still in view, uncovered, deep in the memo's last section, that every figure opens its stored fact at that close, marked as stored with the memo rather than entered by the analyst, and none opens the live model, that an inline figure written with a scale keeps it in the Sources panel, in the live brief and the dated memo alike, that the jump link and the stored evidence work and, in Chrome, that keyboard focus passes through the live brief and its evidence before the dated memo. For a withdrawn memo it checks the notice and that no dated memo is shown. On the committed snapshot every memo is pinned, so these journeys do not run.
