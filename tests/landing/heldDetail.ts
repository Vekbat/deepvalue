import { expect } from "vitest";
import type { ScreenRow } from "@/components/landing/screen";
import { heldValuation, type FilingHold } from "@/data/universe/filingHolds";
import { perShare, signedPercent } from "@/workspace/format";

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");
const regions = (detail: string) => {
  const notices = detail.match(/<div class="market-notice">[^]*?<\/div>/g) ?? [];
  expect(notices).toHaveLength(1);
  const [notice] = notices as [string];
  return { notice, rest: detail.replace(notice, "") };
};

/**
 * A withheld issuer's map detail, region by region: the headline, the method bars and every other part of the panel
 * show no current model value, and only the hold notice cites the last published one, which may equal it to the cent.
 */
export function expectHeldDetail(detail: string, row: ScreenRow, model: ScreenRow, hold: FilingHold) {
  expect([row.value, row.gap, row.method]).toEqual([null, null, null]);
  if (row.valuation) expect([row.valuation.dcf, row.valuation.priceEarnings, row.valuation.evEbitda]).toEqual([null, null, null]);
  expect(row.state).toBe("review");
  const { notice, rest } = regions(detail);
  expect(notice).toContain("Under review");
  expect(notice).toContain(escape(heldValuation(hold.held)));
  const values = [model.value, model.valuation?.dcf, model.valuation?.priceEarnings, model.valuation?.evEbitda]
    .filter((v): v is number => typeof v === "number" && v > 0);
  for (const value of values) expect(rest, perShare(value)).not.toContain(perShare(value));
  if (model.gap !== null) expect(rest).not.toContain(signedPercent(model.gap));
  expect(rest).toContain('<div class="price-pair"><strong>' + perShare(null) + "</strong></div>");
}
