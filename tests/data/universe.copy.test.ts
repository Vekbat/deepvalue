import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { historicalRows } from "../helpers/comparisons";
import { kindModel } from "../../scripts/universe/kindModel";
import { loadSnapshot } from "@/data/providers/demo";
import { companyKind, type CompanyKind } from "@/data/kinds";
import { UNIVERSE, hasSnapshot, type CoverageState, type UniverseEntry } from "@/data/universe";
import { UNIVERSE_COUNTS } from "@/data/universe/directory";

vi.mock("server-only", () => ({}));

/**
 * The README documents the Dec 8 release. Validate the current directory and landing page
 * against the active manifest separately, including every company whose state changes.
 */

const root = process.cwd();
const read = (path: string): string => readFileSync(join(root, path), "utf8");
const readme = read("README.md").split("## Saved coverage")[1]!.split("\n## ")[0]!;
const manifest = JSON.parse(read("src/data/universe/manifest.json")) as { entries: UniverseEntry[] };

const entries = UNIVERSE.entries;
const ofKind = (kind: CompanyKind): UniverseEntry[] => entries.filter((entry) => companyKind(entry) === kind);
const inState = (list: readonly UniverseEntry[], state: CoverageState): UniverseEntry[] => list.filter((entry) => entry.state === state);

/** The first integer a pattern captures in the README, or a failure naming the sentence that is missing. */
function stated(pattern: RegExp, what: string): number {
  const match = readme.match(pattern);
  if (!match) throw new Error(`The README no longer states ${what} in the form ${pattern}; update the test with the copy.`);
  return Number(match[1]);
}

const operating = ofKind("operating");
const banks = ofKind("bank");
const reits = ofKind("reit");
const insurers = ofKind("insurer");
const parts = ofKind("parts");
// The README counts the REIT with a separate review outside the combined pool.
const SEPARATE_REIT = "VMRK";

describe("the manifest's own counts", () => {
  it("total 500, all of them open, and the kinds add up", () => {
    expect(entries).toHaveLength(500);
    expect(entries.filter(hasSnapshot)).toHaveLength(500);
    expect(operating.length + banks.length + reits.length + insurers.length + parts.length).toBe(500);
  });

  it("publishes each captured state and the corresponding operating totals", () => {
    const identity = ({ ticker, cik, state }: UniverseEntry) => [ticker, cik, state].join("/");
    expect(entries.map(identity).sort()).toEqual(manifest.entries.map(identity).sort());
    const captured = manifest.entries.filter(entry => companyKind(entry) === "operating");
    for (const state of ["covered", "covered-with-notes", "covered-with-review", "covered-different-lens"] as const) {
      expect(inState(operating, state)).toHaveLength(inState(captured, state).length);
    }
  });

  it("agree with the counts the app derives from it", () => {
    expect(UNIVERSE_COUNTS).toMatchObject({
      total: 500,
      saved: 500,
      pending: 0,
      notCovered: 0,
      withNotes: inState(entries, "covered-with-notes").length,
      underReview: inState(entries, "covered-with-review").length,
      differentLens: inState(entries, "covered-different-lens").length,
    });
  });
});

describe("the current specialist reviews", () => {
  it("matches each saved model, including insurers moving across the price band", async () => {
    for (const entry of [...banks, ...reits, ...parts, ...insurers]) {
      const kind = companyKind(entry);
      if (kind === "operating") throw Error(entry.ticker);
      const snapshot = await loadSnapshot(entry.ticker);
      const { checks, headline } = await kindModel(kind, snapshot);
      if (kind === "insurer") {
        expect(snapshot.quote?.price, entry.ticker).toBeGreaterThan(0);
        expect(headline.perShare, entry.ticker).toBeTypeOf("number");
        const ratio = headline.perShare! / snapshot.quote!.price;
        expect(checks.find(c => c.id === "valueToPrice")?.ok, entry.ticker).toBe(ratio >= 0.5 && ratio <= 2);
      }
      const partial = kind === "parts" && headline.short === "Partial sum" && headline.perShare === null;
      const review = partial || checks.some(c => !c.ok);
      expect(entry.state === "covered-with-review", entry.ticker).toBe(review);
      expect(Boolean(entry.review), entry.ticker).toBe(review);
    }
  });
});

describe("the README's counts", () => {
  const originalReview = (kind: CompanyKind) => historicalRows
    .filter(row => row.kind === kind && row.state === "review").map(row => row.ticker).sort();
  // Original operating coverage by state from 682cdeea3, universe/manifest.json.
  const original = { passed: 243, notes: 5, lens: 36, review: 139 };

  it("dates the coverage and accounts for every original operating company", () => {
    expect(readme).toContain("In the December 8, 2026 snapshot, all 500");
    expect(stated(/Of the (\d+) operating companies/, "the operating companies"))
      .toBe(Object.values(original).reduce((sum, count) => sum + count, 0));
  });

  it("opens all 500 members", () => {
    expect(stated(/all (\d+) of the index's members open from saved data/, "how many members open")).toBe(entries.length);
  });

  it("counts each kind as the manifest does", () => {
    expect(stated(/the (\d+) banks, lenders and brokers/, "the banks")).toBe(banks.length);
    expect(stated(/[Tt]he (\d+) insurers open/, "the insurers")).toBe(insurers.length);
    expect(stated(/of the (\d+) REITs/, "the REITs")).toBe(reits.length);
    expect(stated(/(\d+) of the \d+ REITs/, "the REITs it opens on a net asset value")).toBe(reits.length - 1);
    expect(stated(/Of the (\d+) operating companies/, "the operating companies")).toBe(operating.length);
    expect(stated(/(\d+) fee businesses among the financials/, "the fee businesses")).toBe(feeBusinesses().length);
  });

  it("identifies the separately reviewed REIT by its saved name and ticker", () => {
    const separate = reits.find(({ ticker }) => ticker === SEPARATE_REIT);
    expect(originalReview("reit")).toContain(SEPARATE_REIT);
    expect(readme).toContain(`${separate?.name} (${SEPARATE_REIT}) is reviewed separately.`);
  });

  it("counts the banks and REITs that pass every check, and those marked for review", () => {
    const pool = historicalRows.filter(row => row.kind === "bank" || (row.kind === "reit" && row.ticker !== SEPARATE_REIT));
    expect(stated(/Of these (\d+),/, "the banks and REITs together")).toBe(pool.length);
    expect(stated(/Of these \d+, (\d+) pass every check/, "the banks and REITs that pass")).toBe(pool.filter(row => row.state === "open").length);
    expect(stated(/and (\d+) are marked for review with the driver named \(American Express/, "the banks and REITs under review")).toBe(pool.filter(row => row.state === "review").length);
  });

  it("counts the operating companies that pass every check", () => {
    expect(stated(/Of the \d+ operating companies, (\d+) pass every check/, "the operating companies that pass")).toBe(original.passed);
  });

  it("counts the operating companies with a note", () => {
    expect(stated(/(\d+) carry a note the app shows/, "the operating companies with a note")).toBe(original.notes);
  });

  it("counts the operating companies on a different lens", () => {
    expect(stated(/(\d+) open on a different lens/, "the operating companies on a different lens")).toBe(original.lens);
  });

  it("counts the operating companies marked for review", () => {
    expect(stated(/(\d+) are marked for review with the driver named \(a data check/, "the operating companies under review")).toBe(original.review);
  });

  it("names the companies it says are under review among the banks, insurers and parts, and no others", () => {
    const named = (names: Record<string, string>): string[] => Object.keys(names).filter((ticker) => readme.includes(names[ticker]!));
    expect(originalReview("bank")).toEqual(["AXP", "HOOD", "IBKR", "RKT"]);
    expect(named({ AXP: "American Express", BNY: "BNY", HOOD: "Robinhood", IBKR: "Interactive Brokers", RKT: "Rocket" }).sort()).toEqual(originalReview("bank"));
    expect(originalReview("reit")).toEqual(["VMRK", "WELL"]);
    expect(originalReview("insurer")).toEqual(["ALL", "PGR"]);
    expect(readme).toContain("Allstate and Progressive are under review.");
    expect(readme).toContain("KKR is under review.");
    expect(originalReview("parts")).toEqual(["KKR"]);
    expect(stated(/(\d+) are marked for review with the driver named \(American Express/, "the banks and REITs under review")).toBe(originalReview("bank").length + 1);
  });

  it("counts the sum-of-the-parts companies it names", () => {
    expect(parts.map((entry) => entry.ticker).sort()).toEqual(["APO", "ARES", "BRK-B", "BX", "KKR"]);
  });
});

describe("the first page's counts", () => {
  const sources = ["src/components/landing/Landing.tsx", "src/components/shell/FeaturedCompanies.tsx", "src/app/page.tsx"].map((path) => ({ path, text: read(path) }));

  it("takes its counts from the manifest and states none of its own", () => {
    for (const { path, text } of sources) {
      // "S&P 500" and "S&amp;P 500" are the index's name; any other 3-digit count would be a number typed into the copy.
      const typed = text.replace(/S&(?:amp;)?P 500/g, "").match(/(?<![\w.#-])(?:[1-9]\d{2,3})(?![\w%.-])/g);
      expect(typed ?? [], `${path} types a count of its own`).toEqual([]);
    }
    expect(sources.find((source) => source.path.endsWith("Landing.tsx"))!.text).toContain("{saved} S&amp;P 500 companies");
    expect(sources.find((source) => source.path.endsWith("FeaturedCompanies.tsx"))!.text).toContain("{UNIVERSE_COUNTS.total}");
    expect(sources.find((source) => source.path.endsWith("FeaturedCompanies.tsx"))!.text).toContain("{UNIVERSE_COUNTS.saved}");
    expect(sources.find((source) => source.path.endsWith("page.tsx"))!.text).toContain("saved={UNIVERSE_COUNTS.saved}");
  });

  it("shows 500 as the saved count and as the total", () => {
    expect(UNIVERSE_COUNTS.saved).toBe(500);
    expect(UNIVERSE_COUNTS.total).toBe(500);
  });
});

/**
 * The README's fee businesses among the financials: insurance brokers, exchanges, asset managers and Coinbase. Index
 * and ratings providers (FactSet, Moody's, MSCI, S&P Global) are in the financials but not in that list.
 */
function feeBusinesses(): UniverseEntry[] {
  const dataProviders = new Set(["FDS", "MCO", "MSCI", "SPGI"]);
  return operating.filter(
    (entry) =>
      entry.gicsSector === "Financials" &&
      (entry.group === "Insurance Brokers" || entry.group === "Asset Management & Custody Banks" || (entry.group === "Financial Exchanges & Data" && !dataProviders.has(entry.ticker))),
  );
}
