// A held issuer's map detail when its last published value equals the current one to the cent. Register:
// tests/fixtures/registers/eleven.json, where AAPL was last published at $142.03 and its model still gives $142.03.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { modelRows, screenRows } from "@/components/landing/screenData";
import { MarketDetail } from "@/components/landing/MarketDetail";
import { filingHold } from "@/data/universe/filingHolds";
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
    if (ticker !== "AAPL") return;
    // Regression: the check rejected the page if the model value appeared anywhere, and the notice cites the held
    // value, the same $142.03, so a correct page failed.
    expect(perShare(hold.held!.value)).toBe(perShare(model.value));
    expect(html).toContain(perShare(model.value));
  }, 60_000);
});
