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

it("admits a memo without sections only as a withheld valuation", () => {
  // Built from whichever memo comes first, so the test does not depend on
  // which companies are withheld this week.
  type Memo = { summary: string; sections: unknown[]; caveats: string[] };
  // When every issuer is pinned to a reviewed memo, build the dated local
  // record a later refresh writes once evidence changes and unpins one.
  const local = Object.entries(briefs).find(([, b]) => (b as { memo?: Memo }).memo) ?? (() => {
    const [t, pinned] = Object.entries(briefs)[0] as [string, { digest: string }];
    const saved = JSON.parse(readFileSync("src/ai/saved/memos-2026-12-11.json", "utf8"))[t];
    return [t, { digest: pinned.digest, savedOn: "2026-12-11", model: null, memo: saved.memo }];
  })();
  const [ticker, brief] = local as [string, { memo: Memo }];
  expect(() => parseArtifact("briefs", { ...briefs, [ticker]: brief }, members)).not.toThrow();
  const memo = (changes: Partial<Memo>) => ({ ...briefs, [ticker]: { ...brief, memo: { ...brief.memo, ...changes } } });
  const held = "The model cannot support a base case while the figures are under review: the peer valuation the headline depends on is unavailable.";
  expect(() => parseArtifact("briefs", memo({ sections: [], summary: held, caveats: ["Valuation withheld."] }), members)).not.toThrow();
  expect(() => parseArtifact("briefs", memo({ sections: [], summary: "The figures are under review.", caveats: ["Valuation withheld."] }), members)).toThrow();
  expect(() => parseArtifact("briefs", memo({ sections: [], summary: held, caveats: [] }), members)).toThrow();
  // Every memo saved today without sections already carries the gate's wording.
  for (const [t, b] of Object.entries(briefs) as [string, { memo?: Memo }][])
    if (b.memo && b.memo.sections.length === 0) expect(b.memo.summary, t).toMatch(/^The model cannot support a base case/);
});
