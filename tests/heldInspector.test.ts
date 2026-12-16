// The inspector shows a hold only on a row the release masked. Tests that verify a model read the unmasked row
// (tests/helpers/modelData.ts); it must show that model's own review, whatever the register holds. Register:
// tests/fixtures/registers/eleven.json (Air Products among those held; every value and accession a fixture).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { filingHold, publishedRow } from "@/data/universe/filingHolds";
import { Inspector } from "@/terminal/Inspector";
import type { ScreenRow } from "@/terminal/catalog";
import { snapshot } from "@/terminal/data";
import { modelSnapshot } from "./helpers/modelData";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("./fixtures/registers/eleven.json")).default }));

const render = (row: ScreenRow) => renderToStaticMarkup(createElement(Inspector, {
  row, version: "test", filingsTrace: 0, field: "price", trace: 0, date: "2026-12-11", names: {}, cases: [], star: false,
  saveCase: vi.fn(), toggle: vi.fn(),
}));

describe("a held issuer's inspector", () => {
  it("cites the hold on the published row and the model's own review on the model row", async () => {
    const hold = filingHold("APD")!;
    const model = (await modelSnapshot()).rows.find(row => row.ticker === "APD")!;
    const published = (await snapshot()).rows.find(row => row.ticker === "APD")!;
    expect([published.state, published.value, published.note?.startsWith("Valuation withheld.")]).toEqual(["review", null, true]);
    expect(model.value).not.toBeNull();
    const held = render(published);
    expect(held).toContain('class="dv-held-filings"');
    expect(held).not.toContain("RECURRING_CHARGE_RULE");
    // Regression: the inspector looked the hold up by ticker, so the model row showed the hold, not its review.
    const own = render(model);
    expect(own).toContain("RECURRING_CHARGE_RULE");
    expect(own).not.toContain('class="dv-held-filings"');
    expect(own).not.toContain(hold.events[0].event.accession);
  }, 120_000);

  it("never falls back to the saved register when a caller's own register does not hold the issuer", async () => {
    const model = (await modelSnapshot()).rows.find(row => row.ticker === "APD")!;
    // Regression: publishedRow(row, undefined) applied the saved register's hold through its default argument.
    expect(publishedRow(model, undefined)).toBe(model);
    expect(publishedRow(model, null)).toBe(model);
  }, 120_000);
});
