// =============================================================================
// MEMO LANE: WHAT A MEMO PROPOSAL MAY CHANGE
// Plain Node, no dependencies: the unprivileged lane job checks its own patch
// with this, and the privileged proposal job (propose.mjs) checks it again from
// the trusted default branch before it writes anything. A proposal may change
// exactly two files, the rewritten memo set and the publication index, and in
// them only the records of the memos this run rewrote. The historical Dec 11
// set is never changed (src/workspace/memoSet.ts fixes it by checksum). Anything
// else is refused: another path, a deleted or renamed file, any added file but
// the first rewritten set, a mode change, another issuer's record, a record
// without its evidence, attribution or basis, or a reformatted file.
// =============================================================================

import { createHash } from "node:crypto";

/** The memo files the site serves (src/workspace/memoSet.ts names the same paths) and the index that pins them. */
export const HISTORICAL_MEMOS = "src/ai/saved/memos-2026-12-11.json";
export const REWRITTEN_MEMOS = "src/ai/saved/memos-rewritten.json";
export const BRIEFS = "src/data/briefs.json";
export const ALLOWED_PATHS = Object.freeze([REWRITTEN_MEMOS, BRIEFS]);

/**
 * A model's words, or a person's from a form, as they may stand in a pull request, an issue or a summary: on one line,
 * naming nobody, and with nothing in them that GitHub or Markdown acts on (a mention, a link, a tag, a [skip] marker).
 */
export const plain = (text) => String(text).replace(/\s+/g, " ").replace(/@/g, "(at)").replace(/\[/g, "(").replace(/\]/g, ")").replace(/[<>]/g, "").replace(/`/g, "'").trim();

/** The held memos a person cleared, less any left out since: leaving one out wins. */
export const clearedIn = ({ excluded, cleared = {} }) => Object.entries(cleared).filter(([ticker]) => !own(excluded, ticker));
/** A person's GitHub login. */
export const LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
/** Who cleared a held memo, and when. */
export const clearedBy = ({ by, at, run }) => plain(`read and cleared by ${by} on ${at.slice(0, 16).replace("T", " ")} UTC, run ${run}`);
/** How an earlier run's memos are proposed again: "without A, and with B, which a person has read". */
export const againWords = (out, read) => [...(out.length ? ["without " + out.join(", ")] : []), ...(read.length ? ["with " + read.join(", ") + ", which a person has read"] : [])].join(", and ");

/** A full reviewer score with this many caught, or fewer, is too close to an alarm (faults.ts, `ALARM`) to stand on unread answers. */
export const CLOSE_CALL = 11;
/** What a full score without an alarm still asks of the owner, or "". */
export const closeCall = ({ alarm, caught, unread }) => (alarm || caught > CLOSE_CALL ? "" : `Read those ${Number(unread)} by hand: unless at least ${CLOSE_CALL + 1 - caught} of them were caught, read every memo proposed this month by hand.`);

const sha = (text) => createHash("sha256").update(text).digest("hex");
/** One digest over a finished memo: its words, and the figures and citations behind them. */
export const memoDigest = (memo, keyed) => sha(JSON.stringify([memo, keyed]));
/** A clearing is a person's login (a bot's holds brackets), a time, a run and the digest of what they read, and nothing else. */
const isClearing = (c) => Object.keys(c).sort().join() === "at,by,memo,run" && Object.values(c).every((x) => typeof x === "string") && LOGIN.test(c.by) && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(c.at) && /^\d+$/.test(c.run);
/**
 * Why a memo may not be published, or null. It is word for word what its writer's checked draft said, or a person has
 * read and cleared exactly the text it is now. No rule about its edits stands in for either.
 */
export function unread({ memo, slots }) {
  const now = memoDigest(memo, slots.keyed), { written, cleared } = slots;
  if (cleared === undefined ? now === written : /^[a-f0-9]{64}$/.test(written) && cleared?.memo === now && isClearing(cleared)) return null;
  return cleared === undefined ? "it is not the text its writer wrote, and nobody has read and cleared it" : "it is not the text that was read and cleared";
}
const fail = (message) => { throw new Error("Memo proposal refused: " + message); };
const format = (value) => JSON.stringify(value, null, 1) + "\n";
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * `git diff --name-status` lines and `git diff --summary` output for the proposal. Every change must be a
 * modification (M) of an allowed path with no mode change, or the addition (A) of the rewritten set while it does not
 * exist yet, and the rewritten set must be among them.
 */
export function checkPaths(nameStatus, summary) {
  const lines = nameStatus.split("\n").filter(Boolean);
  if (!lines.length) fail("it changes nothing");
  let added = false;
  for (const line of lines) {
    const [status, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (!ALLOWED_PATHS.includes(path)) fail(`${path || line} is outside ${ALLOWED_PATHS.join(" and ")}`);
    if (status === "A" && path === REWRITTEN_MEMOS) added = true;
    else if (status !== "M") fail(`${path} is ${status === "A" ? "added" : status === "D" ? "deleted" : "not a plain modification"}`);
  }
  const notes = summary.split("\n").map((line) => line.trim()).filter(Boolean);
  if (notes.some((note) => !(added && note === "create mode 100644 " + REWRITTEN_MEMOS))) fail("it changes a file mode or name");
  if (!lines.some((line) => line === "M\t" + REWRITTEN_MEMOS || line === "A\t" + REWRITTEN_MEMOS)) fail("it does not change the rewritten memo set");
}

/**
 * The historical set, the rewritten set before (null while it does not exist) and after. Returns the issuers whose
 * records changed. Each must be one this run rewrote, of an issuer in the historical set, and its record complete: the
 * evidence that hashes to its digest, both attributions, a review digest and a basis bound to the same digest, on
 * other evidence than the memo it replaces, and its text the one its slots give (`checkSlots`). Every other record must be exactly as it was, the issuers in the
 * historical set's order, and the file in its own format.
 */
export function checkRewritten(historicalText, beforeText, afterText, rewritten) {
  const historical = JSON.parse(historicalText), before = beforeText === null ? {} : JSON.parse(beforeText), after = JSON.parse(afterText);
  if (afterText !== format(after)) fail("the rewritten memo set is not in its own format");
  for (const ticker of Object.keys(before)) if (!own(historical, ticker)) fail(`${ticker} has no historical memo`);
  const expected = Object.keys(historical).filter((ticker) => own(before, ticker) || rewritten.includes(ticker));
  if (JSON.stringify(Object.keys(after)) !== JSON.stringify(expected)) fail("the rewritten memo set gains, loses or reorders issuers other than the rewritten ones");
  const changed = expected.filter((ticker) => JSON.stringify(before[ticker]) !== JSON.stringify(after[ticker]));
  for (const ticker of changed) {
    if (!rewritten.includes(ticker)) fail(`${ticker} was not rewritten in this run`);
    const record = after[ticker];
    const fields = ["digest", "savedOn", "model", "reviewedBy", "reviewDigest", "evidence", "memo", "basis", "slots"];
    if (!record || typeof record !== "object" || JSON.stringify(Object.keys(record)) !== JSON.stringify(fields)) fail(`${ticker}'s record does not have exactly ${fields.join(", ")}`);
    if (typeof record.evidence !== "string" || sha(record.evidence) !== record.digest) fail(`${ticker}'s evidence does not match its digest`);
    if (!record.model || !record.reviewedBy || !/^[a-f0-9]{64}$/.test(record.reviewDigest ?? "")) fail(`${ticker} lacks its attribution or review digest`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(record.savedOn ?? "")) fail(`${ticker} has no date`);
    if (!record.basis || record.basis.digest !== record.digest) fail(`${ticker}'s basis is not bound to its evidence`);
    const old = before[ticker] ?? historical[ticker], evidence = checkSlots(ticker, record);
    if (record.digest === old.digest && evidence === old.slots?.keyed?.evidence) fail(`${ticker}'s new memo is on the evidence of the memo it replaces`);
  }
  if (!changed.length) fail("no memo changed");
  if (rewritten.some((ticker) => !changed.includes(ticker))) fail("the changed memos are not the rewritten ones");
  return changed;
}

const MARK = /\{([a-z][A-Za-z0-9.-]*)\}/g;
const texts = (memo) => [memo.headline, memo.summary, ...memo.sections.flatMap((s) => [s.heading, ...s.paragraphs]), ...memo.caveats];
/**
 * A record's slots (src/workspace/slotMemo.ts): its text with each mark written out must be its memo word for word, and
 * each mark must stand for a figure with a label and a source. Its words must be its writer's, or cleared by a person who
 * read them (`unread`). Returns the digest of the evidence they were resolved against.
 */
function checkSlots(ticker, { memo, slots }) {
  let same = false;
  try {
    const { text, figures, keyed } = slots, plainMemo = texts(memo), marked = texts(text), used = [];
    const written = marked.map((t) => t.replace(MARK, (_, key) => { used.push(key); const f = own(figures, key) ? figures[key] : null; if (!f?.text || !f.label || !f.source?.kind) throw new Error(key); return f.text; }));
    same = ["keyed,text,figures,written", "keyed,text,figures,written,cleared"].includes(Object.keys(slots).join()) && JSON.stringify(written) === JSON.stringify(plainMemo) && !written.some((t) => /[{}[\]]/.test(t)) &&
      memo.sections.length === text.sections.length && memo.sections.every((s, n) => s.paragraphs.length === text.sections[n].paragraphs.length) && JSON.stringify([...new Set(used)]) === JSON.stringify(Object.keys(figures)) && /^[a-f0-9]{16}$/.test(keyed.evidence);
  } catch { same = false; }
  if (!same) fail(`${ticker}'s figures and sources are not those of its text`);
  const problem = unread({ memo, slots });
  if (problem) fail(`${ticker}: ${problem}`);
  return slots.keyed.evidence;
}

/**
 * The publication index before and after, and the rewritten set after: the rewritten issuers now pin their new memo
 * by both digests, and every other entry is exactly as it was.
 */
export function checkBriefs(beforeText, afterText, rewrittenText, rewritten) {
  const before = JSON.parse(beforeText), after = JSON.parse(afterText), memos = JSON.parse(rewrittenText);
  if (afterText !== JSON.stringify(after, null, 2) + "\n") fail("the publication index is not in its own format");
  if (JSON.stringify(Object.keys(after)) !== JSON.stringify(Object.keys(before))) fail("the publication index gains, loses or reorders issuers");
  for (const ticker of Object.keys(before)) {
    if (rewritten.includes(ticker)) {
      if (!memos || typeof memos !== "object" || !own(memos, ticker)) fail(`${ticker} is not in the rewritten memo set`);
      const pin = { digest: memos[ticker].digest, reviewDigest: memos[ticker].reviewDigest };
      if (JSON.stringify(after[ticker]) !== JSON.stringify(pin)) fail(`${ticker} is not pinned to its new memo`);
    } else if (JSON.stringify(after[ticker]) !== JSON.stringify(before[ticker])) fail(`${ticker}'s entry changed, and it was not rewritten`);
  }
}
