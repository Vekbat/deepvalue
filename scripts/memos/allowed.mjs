// =============================================================================
// MEMO LANE: WHAT A MEMO PROPOSAL MAY CHANGE
// Plain Node, no dependencies: the unprivileged lane job checks its own patch
// with this, and the privileged proposal job (propose.mjs) checks it again from
// the trusted default branch before it writes anything. A proposal may modify
// exactly two files, the memo set and the publication index, and in them only
// the records of the memos this run rewrote. Anything else is refused: another
// path, an added, deleted or renamed file, a mode change, another issuer's
// record, a record without its evidence, attribution or basis, or a reformatted file.
// =============================================================================

import { createHash } from "node:crypto";

/** The memo set the site serves (src/workspace/savedMemos.ts, scripts/briefs.ts) and the index that pins it. */
export const MEMO_SET = "src/ai/saved/memos-2026-12-11.json";
export const BRIEFS = "src/data/briefs.json";
export const ALLOWED_PATHS = Object.freeze([MEMO_SET, BRIEFS]);

const sha = (text) => createHash("sha256").update(text).digest("hex");
const fail = (message) => { throw new Error("Memo proposal refused: " + message); };
const format = (value) => JSON.stringify(value, null, 1) + "\n";

/**
 * `git diff --name-status` lines and `git diff --summary` output for the proposal. Every change must be a
 * modification (M) of an allowed path, with no mode change, and the memo set must be among them.
 */
export function checkPaths(nameStatus, summary) {
  const lines = nameStatus.split("\n").filter(Boolean);
  if (!lines.length) fail("it changes nothing");
  for (const line of lines) {
    const [status, ...rest] = line.split("\t");
    const path = rest.join("\t");
    if (status !== "M") fail(`${path || line} is ${status === "A" ? "added" : status === "D" ? "deleted" : "not a plain modification"}`);
    if (!ALLOWED_PATHS.includes(path)) fail(`${path} is outside ${ALLOWED_PATHS.join(" and ")}`);
  }
  if (summary.trim()) fail("it changes a file mode or name");
  if (!lines.some((line) => line === "M\t" + MEMO_SET)) fail("it does not change the memo set");
}

/**
 * The memo set before and after. Returns the issuers whose records changed. Each must be one this run rewrote, and
 * its record complete: the evidence that hashes to its digest, both attributions, a review digest and a basis bound
 * to the same digest. Every other record must be exactly as it was, and the file in its own format.
 */
export function checkMemoSet(beforeText, afterText, rewritten) {
  const before = JSON.parse(beforeText), after = JSON.parse(afterText);
  if (afterText !== format(after)) fail("the memo set is not in its own format");
  const keys = Object.keys(before);
  if (JSON.stringify(Object.keys(after)) !== JSON.stringify(keys)) fail("the memo set gains, loses or reorders issuers");
  const changed = keys.filter((ticker) => JSON.stringify(before[ticker]) !== JSON.stringify(after[ticker]));
  for (const ticker of changed) {
    if (!rewritten.includes(ticker)) fail(`${ticker} was not rewritten in this run`);
    const record = after[ticker];
    const fields = ["digest", "savedOn", "model", "reviewedBy", "reviewDigest", "evidence", "memo", "basis"];
    if (JSON.stringify(Object.keys(record)) !== JSON.stringify(fields)) fail(`${ticker}'s record does not have exactly ${fields.join(", ")}`);
    if (typeof record.evidence !== "string" || sha(record.evidence) !== record.digest) fail(`${ticker}'s evidence does not match its digest`);
    if (!record.model || !record.reviewedBy || !/^[a-f0-9]{64}$/.test(record.reviewDigest ?? "")) fail(`${ticker} lacks its attribution or review digest`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(record.savedOn ?? "")) fail(`${ticker} has no date`);
    if (!record.basis || record.basis.digest !== record.digest) fail(`${ticker}'s basis is not bound to its evidence`);
    if (record.digest === before[ticker]?.digest) fail(`${ticker}'s new memo is on the evidence of the memo it replaces`);
  }
  if (!changed.length) fail("no memo changed");
  if (changed.some((ticker) => !rewritten.includes(ticker)) || rewritten.some((ticker) => !changed.includes(ticker))) fail("the changed memos are not the rewritten ones");
  return changed;
}

/**
 * The publication index before and after: the rewritten issuers now pin their new memo by both digests, and every
 * other entry is exactly as it was.
 */
export function checkBriefs(beforeText, afterText, memoSetText, rewritten) {
  const before = JSON.parse(beforeText), after = JSON.parse(afterText), memos = JSON.parse(memoSetText);
  if (afterText !== JSON.stringify(after, null, 2) + "\n") fail("the publication index is not in its own format");
  if (JSON.stringify(Object.keys(after)) !== JSON.stringify(Object.keys(before))) fail("the publication index gains, loses or reorders issuers");
  for (const ticker of Object.keys(before)) {
    if (rewritten.includes(ticker)) {
      const pin = { digest: memos[ticker].digest, reviewDigest: memos[ticker].reviewDigest };
      if (JSON.stringify(after[ticker]) !== JSON.stringify(pin)) fail(`${ticker} is not pinned to its new memo`);
    } else if (JSON.stringify(after[ticker]) !== JSON.stringify(before[ticker])) fail(`${ticker}'s entry changed, and it was not rewritten`);
  }
}
