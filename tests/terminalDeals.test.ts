import { describe, expect, it } from "vitest";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { byStatus, dealRecords, defaultDealFilter, groupSchema, matchDeals } from "@/terminal/dealBook";
import { dealStats, outcomes } from "@/terminal/outcomes";

const all = PRECEDENT_LIBRARY.deals;
const chemicals = matchDeals(all, defaultDealFilter);

describe("Deal book evidence", () => {
  it("joins each outcome by announcement ID and preserves the transaction universe", () => {
    expect(all).toHaveLength(292);
    const library = new Map(all.map((d) => [d.id, d]));
    expect(library.size).toBe(292);
    expect(Object.keys(outcomes)).toHaveLength(all.length);
    expect(byStatus(all, "Completed")).toHaveLength(287);
    const sources = Object.values(outcomes).map((event) => event!.source);
    expect(new Set(sources).size).toBe(all.length);
    expect(sources.filter((source) => source.startsWith("https://www.sec.gov/Archives/edgar/data/"))).toHaveLength(288);
    expect(all.filter((d) => outcomes[d.id]?.source.includes("/data/" + Number(d.cik) + "/"))).toHaveLength(271);
    expect(all.filter((d) => outcomes[d.id]?.office)).toHaveLength(184);
    expect(all.filter((d) => outcomes[d.id]?.financing)).toHaveLength(7);
    expect(all.filter((d) => outcomes[d.id]?.buyer)).toHaveLength(282);
    for (const [key, event] of Object.entries(outcomes)) {
      const deal = library.get(key);
      expect(deal, key).toBeDefined();
      expect(event?.date, key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(event!.date).toISOString().slice(0, 10)).toBe(event!.date);
      expect(event!.date >= deal!.announced, key).toBe(true);
      expect(event!.date <= PRECEDENT_LIBRARY.builtOn, key).toBe(true);
      const src = new URL(event!.source);
      expect(src.protocol).toBe("https:");
      expect(src.search).toBe("");
      expect(event!.source).not.toBe(deal!.pressRelease);
    }
    expect(byStatus(all, "Announced")).toHaveLength(292);
    expect(
      byStatus(all, "Terminated")
        .map((d) => d.target)
        .sort(),
    ).toEqual(["Akorn", "Albertsons", "Capri", "Rogers Corp", "TEGNA"]);
    const absent = { ...chemicals[0], id: "no-outcome" };
    expect(byStatus([absent], "Pending")).toEqual([]);
    expect(byStatus([absent], "Completed")).toEqual([]);
    expect(byStatus([absent], "Unverified")).toEqual([absent]);
  });
  it("reproduces the two chemical cohorts without reusing the production median or eligibility code", () => {
    const completed = byStatus(chemicals, "Completed");
    expect(chemicals).toHaveLength(7);
    expect(completed).toHaveLength(6);
    expect(byStatus(chemicals, "Terminated")[0].target).toBe("Rogers Corp");
    for (const deals of [chemicals, completed]) {
      const ratios = deals
        .flatMap((d) =>
          d.ebitda != null && d.ebitda > 0 && d.enterpriseValue > 0 && d.enterpriseValue <= 35 * d.ebitda
            ? [d.enterpriseValue / d.ebitda]
            : [],
        )
        .sort((a, b) => a - b);
      const premiums = deals.flatMap((d) => (d.premium == null ? [] : [100 * d.premium])).sort((a, b) => a - b);
      expect(ratios.length).toBe(deals === chemicals ? 6 : 5);
      expect(premiums.length).toBe(deals === chemicals ? 4 : 3);
      const multiple = deals === chemicals ? (ratios[2] + ratios[3]) / 2 : ratios[2];
      const premium = deals === chemicals ? (premiums[1] + premiums[2]) / 2 : premiums[1];
      expect(multiple.toFixed(2)).toBe(deals === chemicals ? "15.15" : "14.99");
      expect(premium.toFixed(2)).toBe(deals === chemicals ? "29.05" : "25.10");
      expect(dealStats(deals)).toEqual({
        ev: multiple.toFixed(2) + "x (" + ratios.length + ")",
        premium: premium.toFixed(2) + "% (" + premiums.length + ")",
      });
    }
    const example = chemicals[0];
    const cap = { ...example, enterpriseValue: 350, ebitda: 10, premium: 0 };
    const excluded = { ...cap, enterpriseValue: 350.1, premium: null };
    expect(dealStats([cap, cap, cap, excluded])).toEqual({
      ev: "35.00x (3)",
      premium: "0.00% (3)",
    });
    expect(dealStats([cap, cap, excluded]).ev).toBe("Insufficient (2)");
  });
  it("intersects named sets, target/buyer, payment, value, announcement and effective close dates", () => {
    const gcp = chemicals.find((d) => d.target === "GCP Applied")!;
    const f = {
      ...defaultDealFilter,
      search: "Gobain GCP",
      payment: "cash",
      minEV: "2332.4",
      maxEV: "2332.4",
      office: "Georgia, US",
      buyer: "Strategic",
      since: gcp.announced,
      until: gcp.announced,
      closedSince: "2022-09-27",
      closedUntil: "2022-09-27",
    };
    expect(matchDeals(all, f, [gcp.id])).toEqual([gcp]);
    expect(matchDeals(all, f, [])).toHaveLength(0);
    expect(matchDeals(all, { ...f, closedUntil: "2022-09-26" })).toHaveLength(0);
    expect(matchDeals(all, { ...defaultDealFilter, closedSince: "2014-01-01" })).toHaveLength(6);
    expect(groupSchema.safeParse([{ name: "", ids: [gcp.id] }]).success).toBe(false);
    expect(groupSchema.safeParse([{ name: "Closed", ids: [gcp.id] }]).success).toBe(true);
  });
  it("retains unavailable and excluded fields, precision and links in workbook rows", () => {
    const ferro = chemicals.find((d) => d.target === "Ferro")!;
    const [header, record] = dealRecords([ferro]);
    expect(header).toHaveLength(record.length);
    const value = (label: string) => record[header.indexOf(label)];
    expect(value("EV / EBITDA")).toBeNull();
    expect(value("EV / revenue")).toBe(ferro.enterpriseValue / ferro.revenue);
    expect(value("Premium (fraction)")).toBe(0.251);
    expect(value("Terms URL")).toBe(ferro.pressRelease);
    expect(value("Outcome URL")).toBe(outcomes[ferro.id]!.source);
    expect(value("Status")).toBe("Completed");
  });
});

it("separates report-only dates, effective dates and repeat targets", () => {
  const anyIndustry = { ...defaultDealFilter, industry: "" };
  const published = all.filter((d) => outcomes[d.id]?.reported);
  expect(published.map((d) => d.target)).toEqual(["Lydall"]);
  expect(matchDeals(all, { ...anyIndustry, closedSince: "2010-01-01" })).toHaveLength(286);
  expect(matchDeals(published, { ...anyIndustry, closedSince: "2010-01-01" })).toHaveLength(0);
  const [headers, record] = dealRecords(published);
  expect(record[headers.indexOf("Event date")]).toBeNull();
  expect(record[headers.indexOf("Completed by (report)")]).toBe("2021-10-08");
  const tegna = matchDeals(all, { ...anyIndustry, search: "TEGNA" });
  expect(tegna.map((d) => [d.acquirer, outcomes[d.id]?.status])).toEqual([
    ["Nexstar", "Completed"],
    ["Standard General", "Terminated"],
  ]);
  // The effective date can differ from the release date.
  expect(outcomes[all.find((d) => d.target === "Welbilt")!.id]?.date).toBe("2022-07-28");
  expect(outcomes[all.find((d) => d.target === "NextGen Healthcare")!.id]?.date).toBe("2023-11-09");
});
