// The data files a weekly release may change, shared by the candidate tree (tree.ts) and the publisher (publish.mjs),
// so a file the stage writes can never be one the publisher rejects as a non-data edit. No application imports: the
// publisher runs with write access and imports nothing from the application.
import assert from "node:assert/strict";

/** Every generated data file a release may modify, besides the members' own company files (src/data/demo/<ticker>.json). */
export const GENERATED_DATA = [
  "universe/pending-filings","universe/carried","demo/peers","reference/outside-filings","universe/manifest","universe/companies",
  "reference/yields","reference/peer-multiples","reference/kind-peer-figures","reference/listedMinorities","reference/lens-figures",
  "reference/betas","briefs","share-figures",
].map(name => "src/data/" + name + ".json");

/**
 * The publisher's check of a staged proposal (`git` runs git in its checkout, with the proposal's patch applied to the
 * index): only modifications, only to generated data files and member company files, and every member's company file
 * among them. Returns the modified paths; throws "Non-data edit" otherwise.
 */
export function checkProposalPaths(git, members) {
  const paths = git("diff","--cached","--name-only","--diff-filter=M").split("\n");
  assert.deepEqual(git("diff","--cached","--name-only").split("\n"),paths);
  const approved = new Set(GENERATED_DATA);
  for (const e of members) {
    const path = "src/data/demo/" + e.ticker + ".json";
    approved.add(path);
    assert(paths.includes(path));
  }
  assert(paths.every(p => approved.has(p)) && git("diff","--cached","--summary") === "","Non-data edit");
  return paths;
}
