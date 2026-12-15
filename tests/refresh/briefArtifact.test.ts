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
  const withheld = Object.entries(briefs).filter(([, b]) => (b as { memo?: { sections: unknown[] } }).memo?.sections.length === 0);
  expect(withheld.map(([ticker]) => ticker)).toEqual(expect.arrayContaining(["COST", "MRNA", "TSLA"]));
  const [ticker, brief] = withheld.find(([t]) => t === "TSLA")!;
  const memo = (brief as { memo: { summary: string } }).memo;
  const altered = { ...briefs, [ticker]: { ...(brief as object), memo: { ...memo, summary: "The figures are under review." } } };
  expect(() => parseArtifact("briefs", altered, members)).toThrow();
});
