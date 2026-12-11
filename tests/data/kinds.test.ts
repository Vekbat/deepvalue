import { describe, expect, it } from "vitest";
import { companyKind, isBuiltKind, kindFromSic } from "@/data/kinds";
import { kindOf, unbuiltKind, UNIVERSE } from "@/data/universe";

describe("company kinds", () => {
  it("reads the GICS sub-industry before the SEC code", () => {
    // Aon files under insurance agents (6411) and CME under security brokers (6200): both are fee businesses.
    expect(companyKind({ ticker: "AON", group: "Insurance Brokers", sic: "6411" })).toBe("operating");
    expect(companyKind({ ticker: "CME", group: "Financial Exchanges & Data", sic: "6200" })).toBe("operating");
    expect(companyKind({ ticker: "BLK", group: "Asset Management & Custody Banks", sic: "6211" })).toBe("operating");
    expect(companyKind({ ticker: "JPM", group: "Diversified Banks", sic: "6021" })).toBe("bank");
    expect(companyKind({ ticker: "GS", group: "Investment Banking & Brokerage", sic: "6211" })).toBe("bank");
    expect(companyKind({ ticker: "PGR", group: "Property & Casualty Insurance", sic: "6331" })).toBe("insurer");
    expect(companyKind({ ticker: "INVH", group: "Single-Family Residential REITs", sic: "6510" })).toBe("reit");
    expect(companyKind({ ticker: "BRK-B", group: "Multi-Sector Holdings", sic: "6331" })).toBe("parts");
    expect(companyKind({ ticker: "UNH", group: "Managed Health Care", sic: "6324" })).toBe("operating");
  });

  it("names the exceptions the sub-industry gets wrong", () => {
    expect(companyKind({ ticker: "BNY", group: "Asset Management & Custody Banks", sic: "6022" })).toBe("bank");
    expect(companyKind({ ticker: "BX", group: "Asset Management & Custody Banks", sic: "6282" })).toBe("parts");
    expect(companyKind({ ticker: "AMP", group: "Asset Management & Custody Banks", sic: "6282" })).toBe("insurer");
  });

  it("falls back to the SEC code with no GICS label", () => {
    expect(kindFromSic("6021")).toBe("bank");
    expect(kindFromSic("6211")).toBe("bank");
    expect(kindFromSic("6331")).toBe("insurer");
    expect(kindFromSic("6324")).toBe("operating");
    expect(kindFromSic("6798")).toBe("reit");
    for (const sic of ["3571", "8062", "7372", null]) expect(kindFromSic(sic)).toBe("operating");
  });

  it("opens every member of a built kind and none of the rest", () => {
    for (const entry of UNIVERSE.entries) {
      if (entry.state === "pending") continue;
      expect(entry.state === "not-covered" && !entry.reason?.startsWith("Too new"), entry.ticker).toBe(!isBuiltKind(companyKind(entry)));
    }
  });

  it("warns about a company of an unbuilt kind, and about no other", () => {
    // Banks, REITs and insurers are built; the sum-of-the-parts companies are not yet.
    for (const ticker of ["JPM", "PLD", "PGR"]) {
      const entry = UNIVERSE.entries.find((e) => e.ticker === ticker)!;
      expect(unbuiltKind({ ticker, cik: entry.cik, sic: entry.sic }), ticker).toBeNull();
    }
    const bx = UNIVERSE.entries.find((e) => e.ticker === "BX")!;
    expect(unbuiltKind({ ticker: "BX", cik: bx.cik, sic: bx.sic })).toBeTruthy();
    const aon = UNIVERSE.entries.find((e) => e.ticker === "AON")!;
    expect(unbuiltKind({ ticker: "AON", cik: aon.cik, sic: aon.sic })).toBeNull();
    // An uploaded report has no CIK: its SEC code decides, whatever ticker it was given.
    expect(kindOf({ ticker: "AON", cik: "", sic: "6331" })).toBe("insurer");
  });
});
