import { describe, expect, it } from "vitest";
import { differentLens } from "@/data/universe/checks";
import { countsOf, lensNote, reviewNote, searchUniverse } from "@/data/universe/directory";
import { hasSnapshot, UNIVERSE, type UniverseEntry } from "@/data/universe";

/** The universe as the directory, search and landing page show it: a company valued on a different lens opens, and says so. */

const entry = (ticker: string, state: UniverseEntry["state"], extra: Partial<UniverseEntry> = {}): UniverseEntry => ({
  ticker, name: ticker, cik: "0000000001", sic: null, group: null, state, ...extra,
});

describe("a company valued on a different lens", () => {
  const duke = entry("DUK", "covered-different-lens", { gicsSector: "Utilities", lens: differentLens({ ticker: "DUK", gicsSector: "Utilities" })! });

  it("opens, and is counted apart from those under review", () => {
    expect(hasSnapshot(duke)).toBe(true);
    const counts = countsOf([duke, entry("AAPL", "covered"), entry("COHR", "covered-with-review"), entry("JPM", "not-covered")]);
    expect(counts).toMatchObject({ total: 4, saved: 3, underReview: 1, differentLens: 1, notCovered: 1 });
  });

  it("says what it is and what it is valued on, in a few words", () => {
    expect(lensNote(duke)).toBe("A regulated utility, valued on earnings multiples");
    expect(lensNote(entry("UNH", "covered-different-lens", { lens: differentLens({ ticker: "UNH", group: "Managed Health Care" })! }))).toBe("A managed care insurer, valued on P/E");
    expect(lensNote(entry("GM", "covered-different-lens", { lens: differentLens({ ticker: "GM" })! }))).toBe("An industrial with a captive finance arm, valued on the comparables");
    expect(lensNote(entry("AAPL", "covered"))).toBeNull();
    expect(reviewNote(duke)).toBeNull();
  });

  it("comes up in search like any company that opens", () => {
    const found = searchUniverse("DUK", 3, [entry("DUKX", "not-covered"), duke]);
    expect(found[0]!.ticker).toBe("DUK");
  });
});

describe("the saved universe", () => {
  it("puts every regulated utility, managed care insurer and captive finance industrial that opens on a different lens, with its reason", () => {
    // 27 regulated utilities (not the merchant generators CEG, VST and NRG), 5 managed care insurers and CVS Health (Aetna), 3 captive finance industrials.
    expect(UNIVERSE.entries.filter((e) => e.state === "covered-different-lens").length).toBeGreaterThanOrEqual(35);
    for (const t of ["CEG", "VST", "NRG"]) expect(UNIVERSE.entries.find((e) => e.ticker === t)?.state).not.toBe("covered-different-lens");
    for (const e of UNIVERSE.entries) {
      if (!hasSnapshot(e)) continue;
      const lens = differentLens(e);
      if (lens) expect({ ticker: e.ticker, state: e.state, lens: e.lens }).toEqual({ ticker: e.ticker, state: "covered-different-lens", lens });
      // A company put on a different lens by hand (the manifest's lensOverride) still says why.
      else if (e.state === "covered-different-lens") expect(e.lens, e.ticker).toMatch(/\.$/);
    }
  });

  it("gives every company under review a reason", () => {
    for (const e of UNIVERSE.entries.filter((x) => x.state === "covered-with-review")) expect(e.review, e.ticker).toMatch(/\.$/);
  });
});
