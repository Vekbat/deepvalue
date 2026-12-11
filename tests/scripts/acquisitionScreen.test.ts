import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { CompanyFactsJson, RawFact } from "@/data/mapping/build";
import type { PrecedentLibrary } from "@/data/precedents/types";
import { ACQUISITION_SHARE_LIMIT, acquisitionScreen, ltmAcquisitionCash } from "../../scripts/capture-precedents";

/**
 * The precedent library's acquisition screen (outside review finding 4): a deal whose target bought a business inside
 * its last twelve months has the acquired business in its enterprise value whole and in its EBITDA in part.
 */

const TAG = "PaymentsToAcquireBusinessesNetOfCashAcquired";
const fact = (start: string, end: string, millions: number, form = "10-K"): RawFact => ({ start, end, val: millions * 1e6, accn: "x", filed: `${end}z`, form });
const facts = (...values: RawFact[]): CompanyFactsJson => ({ facts: { "us-gaap": { [TAG]: { units: { USD: values } } } } });

describe("cash paid for businesses in the twelve months to a date", () => {
  it("takes the fiscal year when it ends on the date", () => {
    expect(ltmAcquisitionCash(facts(fact("2018-01-01", "2018-12-31", 400)), "2018-12-31")?.cash).toBe(400e6);
  });

  it("reads a line the statements omit as nil: Caesars' Centaur (1,578m in the nine months and year of 2018) in the twelve months to March 2019", () => {
    const caesars = facts(fact("2018-01-01", "2018-09-30", 1578, "10-Q"), fact("2018-01-01", "2018-12-31", 1578));
    const found = ltmAcquisitionCash(caesars, "2019-03-31")!;
    expect(found.cash).toBe(1578e6);
    const screen = acquisitionScreen(caesars, "2019-03-31", 16118.1)!;
    // 9.8% of the 16,118.1m enterprise value: under the 10% line (about 3% on the multiple, the business owned for most of the window).
    expect(screen.share).toBeCloseTo(0.0979, 3);
    expect(screen.over).toBe(false);
  });

  it("takes year + year to date − the same span a year earlier: Calgon Carbon's 153.6m of 2016 in the twelve months to June 2017", () => {
    const calgon = facts(fact("2016-01-01", "2016-12-31", 153.599));
    const screen = acquisitionScreen(calgon, "2017-06-30", 1314.4)!;
    expect(screen.cash).toBeCloseTo(153.599e6, 0);
    expect(screen.share).toBeCloseTo(0.1168, 3);
    expect(screen.over).toBe(true);
  });

  it("does not count a purchase that closed before the window, though its prior-year span is not tagged (Alteryx's Trifacta, January 2022)", () => {
    const alteryx = facts(
      fact("2022-01-01", "2022-03-31", 389.769, "10-Q"),
      fact("2022-01-01", "2022-06-30", 389.769, "10-Q"),
      fact("2022-01-01", "2022-12-31", 387.011),
    );
    // The nine months to September 2022 are not tagged; they are no less than the six months' 389.8m.
    expect(ltmAcquisitionCash(alteryx, "2023-09-30")!.cash / 1e6).toBeCloseTo(-2.758, 3);
    expect(acquisitionScreen(alteryx, "2023-09-30", 3596)!.over).toBe(false);
  });

  it("differences the year to date a year earlier where both are tagged", () => {
    const company = facts(
      fact("2020-01-01", "2020-12-31", 500),
      fact("2020-01-01", "2020-06-30", 480, "10-Q"),
      fact("2021-01-01", "2021-06-30", 20, "10-Q"),
    );
    // 500 + 20 − 480: the 480m closed in the first half of 2020, before the window to June 2021 began.
    expect(ltmAcquisitionCash(company, "2021-06-30")!.cash).toBe(40e6);
  });

  it("finds none where no tag is filed", () => {
    expect(ltmAcquisitionCash({ facts: { "us-gaap": {} } }, "2019-03-31")).toBeNull();
  });
});

describe("the screened library", () => {
  const library = JSON.parse(readFileSync(new URL("../../src/data/precedents/library.json", import.meta.url), "utf8")) as PrecedentLibrary;
  const names = library.deals.map((deal) => deal.target);

  it("has the screen at a tenth of enterprise value, the step a charge's add-back is moved by twice over", () => {
    expect(ACQUISITION_SHARE_LIMIT).toBe(0.1);
  });

  it("leaves out Calgon Carbon, Headwaters and the 14 other deals whose target bought a business for more than a tenth of the deal's value, as Arcadium is", () => {
    // By id: Instructure was bought twice (Thoma Bravo in 2019, KKR in 2024); only the second is out.
    const left = ["lib-0000877422-2025-06-23", "lib-0001841804-2024-07-25", "lib-0000830524-2023-07-21", "lib-0001403431-2023-07-19", "lib-0000077877-2023-05-22", "lib-0000877890-2022-01-31", "lib-0001401680-2021-08-05", "lib-0001340127-2019-11-11", "lib-0000820081-2019-08-07", "lib-0001415301-2019-06-24", "lib-0001125920-2019-06-10", "lib-0001279363-2019-03-27", "lib-0000812701-2017-09-21", "lib-0001137411-2017-09-04", "lib-0001003344-2016-11-21", "lib-0001009626-2016-11-02"];
    const ids = new Set(library.deals.map((deal) => deal.id));
    for (const id of left) expect(ids.has(id), id).toBe(false);
    expect(left).toHaveLength(16);
    expect(names).not.toContain("Arcadium");
    expect(names).not.toContain("Calgon Carbon");
    expect(names).not.toContain("Headwaters");
    expect(library.deals).toHaveLength(292);
  });

  it("keeps Caesars, whose 9.8% is under the line", () => {
    const caesars = library.deals.find((deal) => deal.target === "Caesars Entertainment Corp")!;
    expect(caesars.enterpriseValue).toBe(16118.1);
    expect(1578 / caesars.enterpriseValue).toBeLessThan(ACQUISITION_SHARE_LIMIT);
  });
});
