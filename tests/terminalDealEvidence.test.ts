import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import type { LibraryDeal } from "@/data/precedents/types";
import { dealRecords, readDealGroups, updateDealGroups } from "@/terminal/dealBook";
import { DealEvidence } from "@/terminal/Deals";

const { deals } = PRECEDENT_LIBRARY;
const couchbase = deals.find((d) => d.target === "Couchbase")!;
const ferro = deals.find((d) => d.target === "Ferro")!;
const evidence = (d: LibraryDeal) =>
  renderToStaticMarkup(createElement(DealEvidence, { d, outside: false, close: vi.fn() }));

describe("Deal evidence", () => {
  it("shows Couchbase's net cash deduction and negative EBITDA without changing the frozen amounts", () => {
    const html = evidence(couchbase);
    expect(html).toContain("Terms filed Jun 20, 2025.");
    expect(html).toContain("EBITDA −$12.2m");
    expect(html).toContain("EBITDA is not positive. Excluded from the multiple median.");
    expect(html).toContain("$24.50/share in cash × 57.29m diluted shares gives $1,403.7m of equity.");
    expect(html).toContain("Net cash after other claims reduces enterprise value by $141.8m.");
    expect(html).toContain("Offer to enterprise value · $1,261.8m");
    expect(html).toContain("rounded independently");
    const [headers, row] = dealRecords([couchbase]);
    expect(row[headers.indexOf("Claims USD m")]).toBe(-141.8);
    expect(row[headers.indexOf("EBITDA USD m")]).toBe(-12.2);
    expect(row[headers.indexOf("EV / EBITDA")]).toBeNull();
    expect(row[headers.indexOf("EV USD m")]).toBe(1261.8);
    expect(row[headers.indexOf("Offer USD/share")]).toBe(24.5);
  });

  it("distinguishes positive claims, zero and unavailable amounts", () => {
    const html = evidence(ferro);
    expect(html).toContain("Net debt and other claims add $256.7m.");
    expect(html).toContain("EBITDA unavailable.");
    expect(html).not.toContain("EBITDA $0m");
    const zero = evidence({ ...ferro, ebitda: 0, netDebtAndOtherClaims: 0 });
    expect(zero).toContain("EBITDA $0m");
    expect(zero).toContain("Net debt and other claims total $0m.");
    expect(evidence({ ...ferro, netDebtAndOtherClaims: NaN })).toContain("Net debt and other claims are unavailable.");
  });

  it("reconciles offer × shares, signed claims and EBITDA across the saved announcements", () => {
    expect(deals).toHaveLength(292);
    expect(deals.filter((d) => d.netDebtAndOtherClaims < 0)).toHaveLength(110);
    expect(deals.filter((d) => d.ebitda != null && d.ebitda < 0)).toHaveLength(39);
    for (const d of deals) {
      // Capture rounds shares to 0.01m and equity to $0.1m, each within half a step.
      const equityError = Math.abs(d.offerPrice * d.dilutedShares - d.equityValue);
      expect(equityError, d.target).toBeLessThanOrEqual(0.005 * d.offerPrice + 0.05);
      // Three independently rounded amounts can differ by at most one whole tenth.
      const tenths = (amount: number) => Math.round(amount * 10);
      const ev = tenths(d.equityValue) + tenths(d.netDebtAndOtherClaims);
      expect(Math.abs(ev - tenths(d.enterpriseValue)), d.target).toBeLessThanOrEqual(1);
      const html = evidence(d);
      expect(html, d.target).not.toMatch(/\$[-−]|\$—/);
      const claims = Math.abs(d.netDebtAndOtherClaims).toLocaleString("en-US");
      const action = d.netDebtAndOtherClaims < 0 ? "reduces enterprise value by" : "other claims add";
      expect(html, d.target).toContain(`${action} $${claims}m.`);
      if (d.ebitda != null && d.ebitda < 0)
        expect(html, d.target).toContain(`EBITDA −$${Math.abs(d.ebitda).toLocaleString("en-US")}m`);
    }
  });
});

describe("Saved deal groups", () => {
  const a = { name: "Software", ids: [couchbase.id] };
  const b = { name: "Other", ids: [ferro.id, "unavailable-id"] };
  function storage(raw: string | null = null) {
    return {
      getItem: () => raw,
      setItem: vi.fn((key: string, value: string) => {
        expect(key).toBe("deepvalue.deals.groups.v1");
        raw = value;
      }),
    };
  }

  it("removes only the confirmed group and preserves other tabs' additions, including unavailable IDs", () => {
    const local = storage();
    expect(updateDealGroups(local, { save: a })).toEqual([a]);
    const [selected] = readDealGroups(local);
    expect(updateDealGroups(local, { save: b })).toEqual([a, b]);
    expect(updateDealGroups(local, { remove: selected })).toEqual([b]);
    expect(readDealGroups(local)).toEqual([b]);
    expect(updateDealGroups(local, { remove: b })).toEqual([]);
    expect(readDealGroups(local)).toEqual([]);
  });

  it("refuses duplicate names, missing groups and stale confirmations without writing", () => {
    const local = storage(JSON.stringify([a, b]));
    expect(updateDealGroups(local, { save: { ...a, name: " software " } })).toBeNull();
    expect(updateDealGroups(local, { remove: { ...a, name: "Unknown" } })).toBeNull();
    expect(updateDealGroups(local, { remove: { ...a, ids: [ferro.id] } })).toBeNull();
    expect(local.setItem).not.toHaveBeenCalled();
  });

  it("preserves unreadable or ambiguous data and propagates failed writes", () => {
    for (const raw of ["{", JSON.stringify([a, a]), JSON.stringify([a, { ...b, ids: [] }])]) {
      const local = storage(raw);
      expect(() => updateDealGroups(local, { remove: a })).toThrow();
      expect(() => updateDealGroups(local, { save: b })).toThrow();
      expect(local.setItem).not.toHaveBeenCalled();
    }
    const local = storage(JSON.stringify([a, b]));
    local.setItem.mockImplementation(() => {
      throw new Error("Write failed");
    });
    expect(() => updateDealGroups(local, { remove: a })).toThrow("Write failed");
    expect(readDealGroups(local)).toEqual([a, b]);
  });
});
