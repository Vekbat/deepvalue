// Review round 2, blocker 1: the stage writes the carried values (src/data/universe/carried.json) every week, and the
// publisher's own list of data files (publish.mjs on a81ec276) did not name it, so `propose` rejected every weekly release
// as a "Non-data edit". The stage's candidate tree and the publisher now share one list (scripts/refresh/dataPaths.mjs);
// this runs the publisher's path check on a staged git index, as `propose` runs it after applying the proposal's patch.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkProposalPaths, GENERATED_DATA } from "../../scripts/refresh/dataPaths.mjs";
import { CarriedStore, nextStore } from "../../scripts/refresh/carried";
import { checkCarriedStore } from "../../scripts/refresh/manifest";
import { PendingFilings } from "../../scripts/refresh/pendingFilings";

const root = mkdtempSync(join(tmpdir(), "dv-publish-paths-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const members = [{ ticker: "AAA" }, { ticker: "BBB" }];
const put = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
/** The approved paths of publish.mjs on a81ec276, before the shared list. */
const A81EC276 = ["universe/pending-filings", "demo/peers", "universe/manifest", "universe/companies", "reference/yields",
  "reference/outside-filings", "reference/peer-multiples", "reference/kind-peer-figures", "reference/listedMinorities",
  "reference/lens-figures", "reference/betas", "briefs", "share-figures"].map(p => "src/data/" + p + ".json");

git("init", "-q");
for (const path of [...GENERATED_DATA, ...members.map(m => "src/data/demo/" + m.ticker + ".json"), "src/app/page.tsx"]) put(path, "{}\n");
git("add", "-A");
git("-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-qm", "main");
/** Stage a week's proposal: every member file, the register, the carried values, and `extra` (path → text). */
function stage(extra: Record<string, string> = {}) {
  git("reset", "-q", "--hard");
  git("clean", "-qfd");
  const week = { ...Object.fromEntries(members.map(m => ["src/data/demo/" + m.ticker + ".json", '{"week":2}\n'])),
    "src/data/universe/pending-filings.json": '{"week":2}\n', "src/data/universe/carried.json": '{"schema":1,"asOf":"2026-12-18","issuers":{}}\n', ...extra };
  for (const [path, text] of Object.entries(week)) put(path, text);
  git("add", "-A");
}

describe("the publisher's check of a staged proposal", () => {
  it("accepts a week that rewrites the carried values, which a81ec276's list rejected", () => {
    stage();
    const paths: string[] = checkProposalPaths(git, members);
    expect(paths).toContain("src/data/universe/carried.json");
    // a81ec276's list, applied to the same proposal: the carried values were a non-data edit.
    expect(paths.every(p => A81EC276.includes(p) || p.startsWith("src/data/demo/"))).toBe(false);
    expect(GENERATED_DATA).toEqual(expect.arrayContaining([...A81EC276, "src/data/universe/carried.json"]));
  });

  it("still rejects any other edit, an added file and a week without a member's company file", () => {
    stage({ "src/app/page.tsx": "export default 1;\n" });
    expect(() => checkProposalPaths(git, members)).toThrow(/Non-data edit/);
    stage({ "src/data/universe/new.json": "{}\n" });
    expect(() => checkProposalPaths(git, members)).toThrow();
    stage();
    git("reset", "-q", "HEAD", "--", "src/data/demo/BBB.json");
    expect(() => checkProposalPaths(git, members)).toThrow();
  });

  it("is the list the stage's candidate tree accepts (tree.ts)", () => {
    const tree = readFileSync("scripts/refresh/tree.ts", "utf8");
    expect(tree).toMatch(/const generated: readonly string\[\] = GENERATED_DATA;/);
    expect(readFileSync("scripts/refresh/publish.mjs", "utf8")).toMatch(/checkProposalPaths\(git,/);
  });
});

describe("a week that carries nothing", () => {
  const empty = CarriedStore.parse({ schema: 1, asOf: "2026-12-11", issuers: {} });
  const sources = { company: () => { throw Error("read"); }, row: () => { throw Error("read"); }, riskFree: () => { throw Error("read"); } };

  it("leaves the carried values as main's, so the file is not rewritten each week", () => {
    expect(nextStore("2026-12-18", {}, empty, sources)).toEqual(empty);
    // A store that carried last week is replaced by this week's empty one.
    const register = PendingFilings.parse({ schema: 1, asOf: "2026-12-18", issuers: [], releases: [] });
    expect(() => checkCarriedStore(register, empty, "2026-12-18")).not.toThrow();
    // Only an empty store keeps an earlier date; one dated after the release is rejected.
    expect(() => checkCarriedStore(register, { ...empty, asOf: "2026-12-24" }, "2026-12-18")).toThrow(/another release/);
    expect(() => nextStore("2026-12-04", {}, empty, sources)).toThrow(/dated after this run/);
  });
});
