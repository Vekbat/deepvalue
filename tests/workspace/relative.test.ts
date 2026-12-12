import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { toHistoricalFinancials } from "@/data/model";
import { loadSnapshot } from "@/data/providers/demo";
import { buildFootballField } from "@/engines/football/engine";
import type { Deal } from "@/engines/precedents/engine";
import { dealFromEntry, dealsFromCsv, dealsToCsv, SAMPLE_DEALS, type DealEntry } from "@/workspace/deals";
import type { WorkspaceInputs } from "@/workspace/model";
import { peerFigures, type PeerFigures } from "@/workspace/peers";
import { compsFor, peerPrice, precedentsFor, relativeRanges, type PeerData } from "@/workspace/relative";
import { addDeals, addPeer, clearDeals, removeDeal, removePeer, setPeerPrice, updateDeal } from "@/workspace/store";
import { peerSources } from "@/workspace/peerSources";
import { compsImpliedTable, dealTable, peerFiguresTable, peerTable, precedentsImpliedTable, relativeSummaryTable } from "@/workspace/tables/relative";

const figures = new Map<string, PeerFigures>();
beforeAll(async () => {
  for (const ticker of DEMO_TICKERS) figures.set(ticker, peerFigures(toHistoricalFinancials((await loadSnapshot(ticker)).financials), ticker, "LTM"));
});

const peer = (ticker: string, price: number | null = null): PeerData => ({ ...figures.get(ticker)!, price, priceSource: price === null ? null : "test", priceAsOf: price === null ? null : "2026-12-07" });
const peersOf = (tickers: string[], price: number | null = null): Record<string, PeerData> => Object.fromEntries(tickers.map((ticker) => [ticker, peer(ticker, price)]));
const choices = (peers: string[], peerPrices: Record<string, number> = {}) => ({ peers, peerPrices });
const noEdit = (): void => undefined;

describe("the price a peer is valued at", () => {
  it("is the market's when there is one, whatever was typed", () => {
    expect(peerPrice(peer("KO", 60), { peerPrices: { KO: 99 } })).toEqual({ price: 60, typed: false });
  });
  it("is the one typed when the market has none", () => {
    expect(peerPrice(peer("KO"), { peerPrices: { KO: 62 } })).toEqual({ price: 62, typed: true });
  });
  it("is nothing when neither exists", () => {
    expect(peerPrice(peer("KO"), { peerPrices: {} })).toEqual({ price: null, typed: false });
  });
});

describe("comparables in the workspace", () => {
  const tech = ["MSFT", "GOOGL", "AMZN", "META"];

  it("values the company once three peers have a price", () => {
    const subject = figures.get("AAPL")!;
    const none = compsFor(subject, choices(tech), peersOf(tech));
    expect(none.priced).toBe(0);
    expect(none.result.implied).toHaveLength(0);

    const some = compsFor(subject, choices(tech, { MSFT: 420, GOOGL: 180, AMZN: 210 }), peersOf(tech));
    expect(some.priced).toBe(3);
    expect(some.result.implied.map((range) => range.kind)).toContain("evEbitda");
    expect(some.result.statistics.evEbitda?.count).toBe(3);
  });

  it("keeps peers that have not arrived apart from those that have", () => {
    const view = compsFor(figures.get("AAPL")!, choices(["MSFT", "ZZZZ"]), peersOf(["MSFT"]));
    expect(view.peers.map((entry) => entry.ticker)).toEqual(["MSFT"]);
    expect(view.waiting).toEqual(["ZZZZ"]);
  });

  it("gives a company valued on copies of itself its own price back", () => {
    const subject = figures.get("KO")!;
    const twins: Record<string, PeerData> = Object.fromEntries(["A", "B", "C"].map((ticker) => [ticker, { ...subject, ticker, price: 61.5, priceSource: "test", priceAsOf: "2026-12-07" }]));
    const view = compsFor(subject, choices(["A", "B", "C"]), twins);
    for (const range of view.result.implied) expect(range.mid.perShare!).toBeCloseTo(61.5, 6);
  });

  it("lays the peers out with a price to type, then statistics, then the company itself", () => {
    const subject = figures.get("AAPL")!;
    const inputs = choices(tech, { MSFT: 420 }) as WorkspaceInputs;
    const table = peerTable(compsFor(subject, inputs, { ...peersOf(["GOOGL", "AMZN", "META"]), MSFT: peer("MSFT") }), inputs, subject, null, noEdit);
    expect(table.rows.map((row) => row.key)).toEqual(["MSFT", "GOOGL", "AMZN", "META", "section-statistics", "stat-lowerQuartile", "stat-median", "stat-upperQuartile", "stat-mean", "section-subject", "subject"]);
    const typed = table.rows[0]!.cells![0]!;
    expect(typed.value).toBe(420);
    expect(typed.source.kind).toBe("input");
    expect(typed.onEdit).toBeTypeOf("function");
    const empty = table.rows[1]!.cells![0]!;
    expect(empty.value).toBeNull();
    expect(empty.onEdit).toBeTypeOf("function");
    // With no price the company's own row has no multiples, and says why.
    expect(table.rows.at(-1)!.cells!.every((cell) => cell!.value === null)).toBe(true);
  });

  it("shows a market price as sourced, not as something to type", () => {
    const subject = figures.get("AAPL")!;
    const inputs = choices(["MSFT"]) as WorkspaceInputs;
    const cell = peerTable(compsFor(subject, inputs, peersOf(["MSFT"], 420)), inputs, subject, 200, noEdit).rows[0]!.cells![0]!;
    expect(cell.source).toEqual({ kind: "market", source: "test", asOf: "2026-12-07" });
    expect(cell.onEdit).toBeUndefined();
  });

  it("shows what each multiple is built from, in millions", () => {
    const subject = figures.get("AAPL")!;
    const table = peerFiguresTable(compsFor(subject, choices(["MSFT"]), peersOf(["MSFT"])), subject);
    expect(table.rows[0]!.cells![0]!.value).toBeCloseTo(figures.get("MSFT")!.revenue! / 1e6, 6);
    expect(table.rows.at(-1)!.key).toBe("figures-subject");
  });

  it("states the implied value for each multiple, ending in value per share", () => {
    const subject = figures.get("AAPL")!;
    const view = compsFor(subject, choices(tech), peersOf(tech, 150));
    const table = compsImpliedTable(view.result);
    const perShare = table.rows.filter((row) => row.key.endsWith("-perShare"));
    expect(perShare).toHaveLength(view.result.implied.length);
    for (const row of perShare) {
      const [low, mid, high] = row.cells!.map((cell) => cell!.value!);
      expect(low).toBeLessThanOrEqual(mid!);
      expect(mid).toBeLessThanOrEqual(high!);
    }
    // An earnings multiple values the equity directly: no enterprise value row.
    expect(table.rows.map((row) => row.key)).not.toContain("priceEarnings-ev");
  });
});

describe("where a peer's figures come from", () => {
  it("names the filing behind each reported figure, and marks derived and estimated ones as such", async () => {
    const apple = peerSources((await loadSnapshot("AAPL")).financials);
    // Apple's year ends in September, so its last twelve months are its fiscal year, read straight from the 10-K.
    expect(apple.revenue).toMatchObject({ kind: "reported", form: "10-K" });
    expect(apple.ebitda.kind).toBe("derived");
    // Shares outstanding from the latest filing, plus awards and options: built, so derived.
    expect(apple.dilutedShares.kind).toBe("derived");
    expect(apple.netDebtAndOtherClaims.kind).toBe("derived");

    const hca = peerSources((await loadSnapshot("HCA")).financials);
    expect(hca.ebit.kind).toBe("estimated");
    expect(hca.ebitda.kind).toBe("estimated");

    // Caterpillar's debt is read by segment from its own 10-Q (a cited rule), no longer carried forward: derived.
    const cat = peerSources((await loadSnapshot("CAT")).financials);
    expect(cat.netDebtAndOtherClaims).toMatchObject({ kind: "derived" });
  });

  it("shows those sources in the peer figures table, for the peers and for the company itself", async () => {
    const withSources = async (ticker: string) => ({ ...figures.get(ticker)!, sources: peerSources((await loadSnapshot(ticker)).financials) });
    const subject = await withSources("AAPL");
    const peer: PeerData = { ...(await withSources("HCA")), price: null, priceSource: null, priceAsOf: null };
    const table = peerFiguresTable(compsFor(subject, choices(["HCA"]), { HCA: peer }), subject);
    const kinds = (row: number) => table.rows[row]!.cells!.map((cell) => cell!.source.kind);
    expect(kinds(0)).toEqual(["derived", "estimated", "estimated", "derived", "derived", "derived"]);
    expect(table.rows.at(-1)!.cells![5]!.source.kind).toBe("derived");
    expect(new Set(table.rows.flatMap((row) => row.cells?.map((cell) => cell!.source.kind) ?? []))).not.toContain("model");
  });
});

describe("the figures behind the chart's bars", () => {
  it("gives every comparables and precedents bar a row, keyed by the bar's own id", () => {
    const subject = figures.get("AAPL")!;
    const tech = ["MSFT", "GOOGL", "AMZN", "META"];
    const comps = compsFor(subject, choices(tech), peersOf(tech, 150));
    const precedents = precedentsFor(subject, SAMPLE_DEALS, 200);
    const { ranges } = relativeRanges(comps, precedents, SAMPLE_DEALS);
    const table = relativeSummaryTable(comps.result, precedents, SAMPLE_DEALS);
    for (const range of ranges) {
      const row = table.rows.find((entry) => entry.key === range.id)!;
      expect(row.cells!.map((cell) => cell!.value)).toEqual([range.low, range.mid, range.high]);
    }
    expect(table.rows.find((row) => row.key === "section-precedents")!.label).toContain("invented deals");
    expect(relativeSummaryTable(compsFor(subject, choices([]), {}).result, precedentsFor(subject, [], null), []).rows).toEqual([]);
  });
});

describe("precedents in the workspace", () => {
  it("applies deals entered in $ millions to a company held in dollars", () => {
    const subject = figures.get("KO")!;
    const result = precedentsFor(subject, SAMPLE_DEALS, 60);
    const ebitda = result.implied.find((range) => range.method === "evEbitda")!;
    // The deals' EBITDA is before stock-based compensation, so the company's is put on the same basis.
    const adjusted = subject.ebitda! + Math.max(subject.stockCompensation ?? 0, 0);
    const expected = (adjusted * ebitda.applied.mid - subject.netDebtAndOtherClaims!) / subject.dilutedShares!;
    expect(ebitda.mid).toBeCloseTo(expected, 6);
    const premium = result.implied.find((range) => range.method === "premium")!;
    expect(premium.mid).toBeCloseTo(60 * (1 + result.statistics.premium!.median), 9);
  });

  it("lays the deals out with editable figures and their statistics", () => {
    const table = dealTable(precedentsFor(figures.get("KO")!, SAMPLE_DEALS, null), noEdit);
    expect(table.rows.slice(0, 6).map((row) => row.key)).toEqual(SAMPLE_DEALS.map((deal) => deal.id));
    expect(table.columns.map((column) => column.key)).toEqual(["announced", "acquirer", "enterpriseValue", "revenue", "ebitda", "evRevenue", "evEbitda", "premium"]);
    // The date and the acquirer are words, shown as entered and not editable in place.
    expect(table.rows[0]!.cells![0]).toMatchObject({ text: "2025-11-04", value: null, source: { kind: "entry" } });
    expect(table.rows[0]!.cells![1]).toMatchObject({ text: "Sample strategic buyer" });
    expect(table.rows[0]!.cells![1]!.onEdit).toBeUndefined();
    expect(table.rows[0]!.cells![2]!.onEdit).toBeTypeOf("function");
    expect(table.rows[0]!.cells![2]!.source).toMatchObject({ kind: "input" });
    expect(JSON.stringify(table.rows[0]!.cells![2]!.source)).toContain("sample deal");
    expect(table.rows.find((row) => row.key === "stat-median")!.cells![6]!.value).toBeGreaterThan(5);
    expect(precedentsImpliedTable(precedentsFor(figures.get("KO")!, SAMPLE_DEALS, null)).rows.some((row) => row.key === "evEbitda-perShare")).toBe(true);
  });
});

describe("bars for the football field", () => {
  const subject = () => figures.get("AAPL")!;
  const tech = ["MSFT", "GOOGL", "AMZN", "META"];

  it("gives the comparables two bars and the precedents theirs, and they fit one field", () => {
    const comps = compsFor(subject(), choices(tech), peersOf(tech, 150));
    const precedents = precedentsFor(subject(), SAMPLE_DEALS, 200);
    const { ranges, missing } = relativeRanges(comps, precedents, SAMPLE_DEALS);
    expect(ranges.map((range) => range.id)).toEqual(["comps-evEbitda", "comps-priceEarnings", "precedents-evEbitda", "precedents-premium"]);
    expect(missing).toEqual([]);
    // Bars built on sample deals say so in their name, and are drawn but not weighed.
    const sampleBar = ranges.find((range) => range.id === "precedents-evEbitda")!;
    expect(sampleBar.label).toBe("Sample precedents, EV / EBITDA");
    expect(sampleBar.basis).toContain("invented deals");
    expect(sampleBar.illustrative).toBe(true);
    expect(ranges.find((range) => range.id === "comps-evEbitda")!.illustrative).toBeUndefined();
    const field = buildFootballField({ ranges, sharePrice: 200 });
    expect(field.ranges).toHaveLength(4);
    const realOnly = buildFootballField({ ranges: ranges.filter((range) => !range.illustrative), sharePrice: 200 });
    expect(field.overlap).toEqual(realOnly.overlap);
    expect(field.centralValue).toBe(realOnly.centralValue);
    expect(field.domain!.min).toBeLessThanOrEqual(Math.min(...ranges.map((range) => range.low)));
  });

  it("says what is needed when a method has no bar", () => {
    const empty = relativeRanges(compsFor(subject(), choices([]), {}), precedentsFor(subject(), [], null), []);
    expect(empty.ranges).toEqual([]);
    expect(empty.missing.map((entry) => entry.reason)).toEqual([
      "No peers are chosen yet. Add them on the Comps tab.",
      "No deals are entered yet. Add them on the Precedents tab.",
    ]);
    const unpriced = relativeRanges(compsFor(subject(), choices(tech), peersOf(tech)), precedentsFor(subject(), SAMPLE_DEALS.slice(0, 2), null), SAMPLE_DEALS.slice(0, 2));
    expect(unpriced.missing[0]!.reason).toContain("0 of 4 peers have a share price");
    expect(unpriced.missing[1]!.reason).toContain("2 deals are entered");
  });
});

describe("editing peers and deals", () => {
  const base = { peers: ["KO"], peerPrices: { KO: 60 }, deals: [] as Deal[] } as unknown as WorkspaceInputs;

  it("adds a peer once, in capitals", () => {
    expect(addPeer(base, " pep ").peers).toEqual(["KO", "PEP"]);
    expect(addPeer(base, "ko")).toBe(base);
    expect(addPeer(base, "  ")).toBe(base);
  });

  it("forgets a removed peer's typed price", () => {
    const next = removePeer(base, "KO");
    expect(next.peers).toEqual([]);
    expect(next.peerPrices).toEqual({});
    expect(removePeer(base, "PEP")).toBe(base);
  });

  it("sets and clears a typed price", () => {
    expect(setPeerPrice(base, "KO", 61).peerPrices).toEqual({ KO: 61 });
    expect(setPeerPrice(base, "KO", null).peerPrices).toEqual({});
    expect(setPeerPrice(base, "KO", 60)).toBe(base);
  });

  it("adds, changes and removes deals, never the same deal twice", () => {
    const loaded = addDeals(base, SAMPLE_DEALS);
    expect(loaded.deals).toHaveLength(6);
    expect(addDeals(loaded, SAMPLE_DEALS)).toBe(loaded);
    expect(updateDeal(loaded, "sample-1", "ebitda", 400).deals[0]!.ebitda).toBe(400);
    expect(updateDeal(loaded, "sample-1", "ebitda", 380)).toBe(loaded);
    expect(removeDeal(loaded, "sample-2").deals.map((deal) => deal.id)).not.toContain("sample-2");
    expect(clearDeals(loaded).deals).toEqual([]);
    expect(clearDeals(base)).toBe(base);
  });

  it("never mixes sample deals with the analyst's own", () => {
    const own: Deal = { ...SAMPLE_DEALS[0]!, id: "own-1", target: "Real target", sample: undefined };
    const loaded = addDeals(base, SAMPLE_DEALS);
    // A deal of the analyst's own replaces the samples.
    expect(addDeals(loaded, [own]).deals.map((deal) => deal.id)).toEqual(["own-1"]);
    // Samples are not added beside deals already entered.
    const entered = addDeals(base, [own]);
    expect(addDeals(entered, SAMPLE_DEALS)).toBe(entered);
    // A second deal of the analyst's own is simply added.
    expect(addDeals(entered, [{ ...own, id: "own-2" }]).deals.map((deal) => deal.id)).toEqual(["own-1", "own-2"]);
  });

  it("marks a set as samples if even one sample is in it", () => {
    // The store keeps the two apart, but a set that mixes them must still never read as evidence.
    const subject = figures.get("AAPL")!;
    const mixed: Deal[] = [...SAMPLE_DEALS, { ...SAMPLE_DEALS[0]!, id: "own-1", sample: undefined }];
    const { ranges } = relativeRanges(compsFor(subject, choices([]), {}), precedentsFor(subject, mixed, null), mixed);
    expect(ranges.every((range) => range.illustrative)).toBe(true);
    expect(relativeSummaryTable(compsFor(subject, choices([]), {}).result, precedentsFor(subject, mixed, null), mixed).rows[0]!.label).toContain("invented deals");
  });
});

describe("entering and importing deals", () => {
  const entry = (fields: Partial<DealEntry>): DealEntry => ({ target: "Target", acquirer: "Buyer", announced: "2025-06-17", enterpriseValue: "1,200", revenue: "600", ebitda: "100", premium: "30%", consideration: "cash", source: "", ...fields });

  it("reads figures as a person types them", () => {
    const result = dealFromEntry(entry({ enterpriseValue: "$1,200.5", ebitda: "(25)" }), "d1");
    if (!("deal" in result)) throw new Error(result.problems.join(" "));
    expect(result.deal).toMatchObject({ id: "d1", enterpriseValue: 1200.5, revenue: 600, ebitda: -25, premium: 0.3, consideration: "cash" });
  });

  it("says what to change when an entry cannot be a deal", () => {
    const result = dealFromEntry(entry({ target: " ", announced: "17/06/2025", enterpriseValue: "lots", premium: "" }), "d1");
    expect("problems" in result && result.problems).toEqual(["Name the target.", "Write the date as year-month-day, for example 2025-06-17.", "Enterprise value is not a number."]);
    // Each problem names the fields it is about, so the form can mark them.
    expect("problems" in result && result.fields).toEqual(["target", "announced", "enterpriseValue"]);
    const empty = dealFromEntry(entry({ enterpriseValue: "", premium: "" }), "d1");
    expect("problems" in empty && empty.problems[0]).toContain("enterprise value or a premium");
    expect("problems" in empty && empty.fields).toEqual(["enterpriseValue", "premium"]);
  });

  it("round-trips through CSV", () => {
    const csv = dealsToCsv(SAMPLE_DEALS);
    const back = dealsFromCsv(csv, (i) => `in-${i}`);
    expect(back.error).toBeNull();
    expect(back.rejected).toEqual([]);
    expect(back.deals).toHaveLength(6);
    back.deals.forEach((deal, i) => {
      const original = SAMPLE_DEALS[i]!;
      expect(deal).toMatchObject({ target: original.target, acquirer: original.acquirer, announced: original.announced, enterpriseValue: original.enterpriseValue, revenue: original.revenue, ebitda: original.ebitda, consideration: original.consideration });
      expect(deal.premium!).toBeCloseTo(original.premium!, 9);
      // A CSV round trip cannot turn invented examples into valuation evidence.
      expect(deal.sample).toBe(true);
    });
  });

  it("reads quoted fields, columns in any order, and reports rows it cannot use", () => {
    const csv = 'premium_pct,target,enterprise_value_musd\n25,"Widgets, Inc.",900\nabc,Gadgets,700\n,,\n40,,500\n';
    const result = dealsFromCsv(csv, (i) => `in-${i}`);
    expect(result.deals.map((deal) => deal.target)).toEqual(["Widgets, Inc."]);
    expect(result.deals[0]).toMatchObject({ premium: 0.25, enterpriseValue: 900, acquirer: "Not stated" });
    expect(result.rejected).toEqual([
      { line: 3, problems: ["Premium is not a number."] },
      { line: 5, problems: ["Name the target."] },
    ]);
  });

  it("ignores the byte-order mark a spreadsheet program puts at the start of a file", () => {
    const result = dealsFromCsv("\uFEFFtarget,enterprise_value_musd\nWidgets,900\n", () => "x");
    expect(result.error).toBeNull();
    expect(result.deals).toHaveLength(1);
  });

  it("refuses a file with no target column, and an empty one", () => {
    expect(dealsFromCsv("name,value\nA,1\n", () => "x").error).toContain('"target"');
    expect(dealsFromCsv("", () => "x").error).toBe("The file is empty.");
  });
});
