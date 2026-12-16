// A held issuer's map detail shows no current value outside its hold notice, even when the value last published equals
// the current one to the cent. Register: tests/fixtures/registers/eleven.json; the equal case is built from the model
// under test, so it holds whatever this week's inputs (a Treasury rate change moves the model and the fixture alike).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { modelRows, screenRows } from "@/components/landing/screenData";
import { MarketDetail } from "@/components/landing/MarketDetail";
import { filingHold, publishedRow } from "@/data/universe/filingHolds";
import { perShare } from "@/workspace/format";
import { expectHeldDetail } from "./heldDetail";

vi.mock("server-only", () => ({}));
vi.mock("@/data/universe/pending-filings.json", async () => ({ default: (await import("../fixtures/registers/eleven.json")).default }));

const detail = (row: Awaited<ReturnType<typeof screenRows>>[number]) => renderToStaticMarkup(createElement(MarketDetail, {
  row, locked: false, picked: false, full: false, pinned: false, onCompare: vi.fn(), onPin: vi.fn(), onRelease: vi.fn(),
}));

describe("a withheld issuer on the market map", () => {
  it.each(["AAPL", "JPM", "O", "BRK-B", "NWSA"])("shows no current value for %s outside the hold notice", async ticker => {
    const [rows, models] = await Promise.all([screenRows(), modelRows()]);
    const row = rows.find(entry => entry.ticker === ticker)!;
    const model = models.find(entry => entry.ticker === ticker)!;
    const hold = filingHold(ticker)!;
    const html = detail(row);
    expectHeldDetail(html, row, model, hold);
  }, 60_000);

  it("cites only the held value when it equals the current model value", async () => {
    const model = (await modelRows()).find(entry => entry.ticker === "AAPL")!;
    expect(model.value).not.toBeNull();
    // Last week's headline, equal to this week's model to the cent: taken from the model under test, never a constant
    // (the fixture pinned $142.03, which a 4.88% to 4.89% Treasury change broke).
    const hold = { ...filingHold("AAPL")!,
      held: { asOf: "2026-12-04", price: model.price, value: model.value, method: model.method, gap: model.gap } };
    const row = publishedRow(model, hold);
    const html = detail(row);
    expectHeldDetail(html, row, model, hold);
    // The page cites the value as last published, so a check of the whole page would fail a correct one.
    expect(html).toContain(perShare(model.value));
  }, 60_000);
});
