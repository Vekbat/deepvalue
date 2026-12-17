import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseArtifact } from "../../scripts/refresh/artifacts";
import manifest from "../../src/data/universe/manifest.json";

// The Friday stage rewrites briefs.json and admits it only through this gate.
// memos:check proves the archive is what modelBrief builds, so every memo,
// withheld or not, must pass here before it can reach a release.
const members = new Set(manifest.entries.map(entry => entry.ticker));
const briefs = JSON.parse(readFileSync("src/data/briefs.json", "utf8"));

it("admits the saved memo archive through the release gate", () => {
  expect(() => parseArtifact("briefs", briefs, members)).not.toThrow();
});

const pin = { digest: "a".repeat(64), reviewDigest: "b".repeat(64) };
const local = {
  digest: "c".repeat(64), savedOn: "2026-12-18", model: null, reviewReasons: ["filings"],
  memo: { headline: "Model brief", summary: "Check margins.", caveats: ["Estimates."],
    sections: [{ heading: "Forecast", paragraphs: ["Review the base case."] }] },
};

it("admits all, some or no pins while still requiring an entry for every issuer", () => {
  const issuers = new Set(["APD", "HCA"]);
  for (const rows of [{ APD: pin, HCA: pin }, { APD: local, HCA: pin }, { APD: local, HCA: local }])
    expect(() => parseArtifact("briefs", rows, issuers)).not.toThrow();
  expect(() => parseArtifact("briefs", { APD: local }, issuers)).toThrow();
});

it("admits a dated pin to the reviewed memo a brief replaces, shown or withdrawn by a named rule", () => {
  const issuers = new Set(["APD", "HCA"]);
  const dated = { digest: "d".repeat(64), reviewDigest: "e".repeat(64), asOf: "2026-12-11", cik: "0000002969", company: "Air Products" };
  const rows = (pin: unknown) => ({ APD: { ...local, dated: pin }, HCA: local });
  const since = { withdrawn: "2026-12-18" };
  for (const pin of [dated, { ...dated, stale: ["filing-hold"], withdrawn: dated.asOf }, { ...dated, ...since, stale: ["price-move"] }, { ...dated, ...since, stale: ["filing-hold", "new-report", "age"] }])
    expect(() => parseArtifact("briefs", rows(pin), issuers)).not.toThrow();
  for (const pin of [{ ...dated, ...since, stale: [] }, { ...dated, ...since, stale: ["price moved"] }, { ...dated, asOf: "Dec 11" },
    { ...dated, reviewDigest: undefined }, { ...dated, memo: local.memo },
    // A withdrawal names its reasons and the first close it was made at: both or neither.
    { ...dated, stale: ["price-move"] }, { ...dated, ...since }, { ...dated, stale: ["age"], withdrawn: "2026-12-10" },
    { ...dated, stale: ["age"], withdrawn: "Dec 18" },
    // It names the issuer the memo is about.
    { ...dated, cik: undefined }, { ...dated, cik: "2969" }, { ...dated, company: "" }, { ...dated, company: undefined }])
    expect(() => parseArtifact("briefs", rows(pin), issuers)).toThrow();
  // Only a local brief carries one: a current pin is the memo itself.
  expect(() => parseArtifact("briefs", { APD: { ...pin, dated }, HCA: local }, issuers)).toThrow();
});

it("admits a memo without sections only as a withheld valuation", () => {
  type Memo = typeof local.memo;
  const memo = (changes: Partial<Memo>) => ({ ...briefs, APD: { ...local, memo: { ...local.memo, ...changes } } });
  const held = "The model cannot support a base case while the figures are under review: the peer valuation the headline depends on is unavailable.";
  expect(() => parseArtifact("briefs", memo({ sections: [], summary: held, caveats: ["Valuation withheld."] }), members)).not.toThrow();
  expect(() => parseArtifact("briefs", memo({ sections: [], summary: "The figures are under review.", caveats: ["Valuation withheld."] }), members)).toThrow();
  expect(() => parseArtifact("briefs", memo({ sections: [], summary: held, caveats: [] }), members)).toThrow();
  // Every memo saved today without sections already carries the gate's wording.
  for (const [t, b] of Object.entries(briefs) as [string, { memo?: Memo }][])
    if (b.memo && b.memo.sections.length === 0) expect(b.memo.summary, t).toMatch(/^The model cannot support a base case/);
});
