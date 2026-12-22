// =============================================================================
// A consolidated captive's pages show two net debts and two margins on different bases, on purpose: the DCF takes the
// industrial business's own debt and cash (netDebtAsValued) and its margins are without the finance arm's EBITDA, while
// the enterprise value at the market price takes the comparables' consolidated net debt less the arm's receivables
// (captiveMarketClaims) and the operating assumptions are the consolidated company's. Every such figure names its basis,
// each printed sum adds up to the figure beside it, and a company without a captive finance arm keeps its words.
//
// Fixed inputs, so a weekly data release moves nothing checked here: GM, Caterpillar and Deere's Dec 11 saved statements
// (tests/fixtures/dec11) and their finance arms' figures as committed at d820e01c (tests/fixtures/finance-arms.json),
// in place of src/data/reference/lens-figures.json and finance-receivables.json. Deere's saved data may be withheld by a
// filing hold; assembleWorkspace applies none, so its page is checked as it shows once a hold ends.
// =============================================================================

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import receivablesFile from "@/data/reference/finance-receivables.json";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { CompsTab } from "@/components/tabs/CompsTab";
import { FinancialsTab } from "@/components/tabs/FinancialsTab";
import { seededPeers } from "@/data/reference/peerMultiples";
import { setOverride } from "@/workspace/store";
import { DcfTab } from "@/components/tabs/DcfTab";
import type { SheetCell, SheetRow } from "@/components/ui/Sheet";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { toHistoricalFinancials } from "@/data/model";
import { buildWorkbook, DCF_ROW, SHEET } from "@/export/build";
import { findSheet } from "@/export/model";
import { adjustedFinancials } from "@/workspace/adjustments";
import { parseFigure, percent } from "@/workspace/format";
import { assembleWorkspace } from "@/workspace/load";
import { evaluate, netDebtAsValued } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import type { Term } from "@/workspace/terms";
import { dec11Snapshot } from "../fixtures/dec11";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/data/reference/peer-multiples.json", async () => {
  const { readFileSync } = await import("node:fs");
  return { default: JSON.parse(readFileSync(new URL("../fixtures/dec11/peer-multiples.json", import.meta.url), "utf8")) };
});
vi.mock("@/data/reference/lens-figures.json", async () => {
  const { readFileSync } = await import("node:fs");
  return { default: JSON.parse(readFileSync(new URL("../fixtures/finance-arms.json", import.meta.url), "utf8")).lens };
});
vi.mock("@/data/reference/finance-receivables.json", async () => {
  const { readFileSync } = await import("node:fs");
  return { default: JSON.parse(readFileSync(new URL("../fixtures/finance-arms.json", import.meta.url), "utf8")).receivables };
});
// Every table's rows as the page hands them over, labels, figures and their sums, by the table's id.
const SHEETS = vi.hoisted(() => new Map<string, SheetRow[]>());
vi.mock("@/components/ui/Sheet", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/ui/Sheet")>();
  return {
    ...original,
    Sheet: (props: { id: string; rows: SheetRow[] }) => {
      SHEETS.set(props.id, props.rows);
      return null;
    },
  };
});

const companies = (receivablesFile as { companies: Record<string, { date: string }> }).companies;
const gmReceivablesDate = companies.GM!.date;
afterEach(() => {
  companies.GM!.date = gmReceivablesDate;
});

const visible = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

async function workspace(ticker: "GM" | "DE" | "CAT" | "CMI"): Promise<WorkspaceData> {
  const { financials, quote } = dec11Snapshot(ticker);
  const data = await assembleWorkspace(financials, quote, { financials: "fixture", prices: "fixture", demoFinancials: true, demoPrices: true });
  const peers = ["CAT", "DE", "CMI", "GM"].filter((peer) => peer !== ticker);
  return { ...data, defaults: { ...data.defaults, peers }, peerSeed: seededPeers(peers) };
}

/** Render a tab and keep the rows of every table it shows, and its visible text. */
function render(data: WorkspaceData, tab: ReactNode) {
  SHEETS.clear();
  const props = { data, children: tab };
  const text = visible(renderToStaticMarkup(createElement(WorkspaceProvider, props)));
  return { text, sheets: new Map(SHEETS) };
}
const overview = (data: WorkspaceData) => render(data, createElement(OverviewTab, { onOpen: () => {} }));
const dcf = (data: WorkspaceData) => render(data, createElement(DcfTab));

const row = (rows: SheetRow[] | undefined, key: string): SheetRow => {
  const found = rows?.find((entry) => entry.key === key);
  if (!found) throw new Error(`No row ${key}`);
  return found;
};
const cell = (rows: SheetRow[] | undefined, key: string, index = 0): SheetCell => row(rows, key).cells![index]!;
const formula = (target: SheetCell): string => ("formula" in target.source ? target.source.formula : "");
const termsOf = (target: SheetCell): Term[] => ("terms" in target.source ? target.source.terms ?? [] : []);
/** A tape of sums and differences worked through, from the figures as printed. */
const worked = (terms: Term[]): number => terms.reduce((total, entry, i) => {
  const value = parseFigure(entry.display, "millions");
  if (value === null) throw new Error(`Unreadable ${entry.display}`);
  if (i === 0) return value;
  if (entry.op === "+") return total + value;
  if (entry.op === "−") return total - value;
  throw new Error(`Not a sum: ${entry.op}`);
}, 0);

describe("GM's Overview names which net debt each figure is", () => {
  it("chooses the article from the displayed adjusted margin", async () => {
    const data = await workspace("GM");
    const income = data.company.ltm.incomeStatement!;
    const adjustments = data.defaults.ebitdaAdjustments;
    const adjusted = adjustedFinancials(toHistoricalFinancials(data.company), adjustments);
    adjustments.other += (income.revenue!.value * 0.087 - adjusted.ltm.incomeStatement!.ebitda!) / 1e6;
    expect(overview(data).text).toContain("at an 8.7% adjusted EBITDA margin");
  });

  it("prints the DCF's industrial net debt and the market's consolidated claims, each adding up from what it names", async () => {
    const { sheets } = overview(await workspace("GM"));
    const rows = sheets.get("overview-figures");

    expect(row(rows, "netDebt").label).toBe("Net debt in the DCF (industrial business)");
    const net = cell(rows, "netDebt");
    expect(termsOf(net).map((t) => t.label)).toEqual(["Industrial debt", "Industrial cash"]);
    // GM's industrial cash exceeds its industrial debt at Sep 30, 2026: 15,799 − 23,374.
    expect(termsOf(net).map((t) => t.display)).toEqual(["15,799", "23,374"]);
    expect(worked(termsOf(net))).toBe(Math.round(net.value!));
    expect(Math.round(net.value!)).toBe(-7575);
    expect(formula(net)).toContain("The DCF uses the industrial business's own debt less its own cash.");
    expect(formula(net)).toContain("adds GM Financial at its price to book");
    expect(formula(net)).toContain("consolidated net debt less GM Financial's receivables");
    expect(formula(net)).not.toContain("the enterprise value below adds the same figure");

    expect(row(rows, "leverage").label).toBe("Net debt in the DCF / consolidated adjusted EBITDA");
    expect(formula(cell(rows, "leverage"))).toContain("above ÷ adjusted EBITDA, which is the consolidated company's, GM Financial's included");
    expect(row(rows, "ebitdaMargin").label).toBe("EBITDA margin, consolidated");
    expect(formula(cell(rows, "ebitdaMargin"))).toBe("EBITDA ÷ revenue, both the consolidated company's, GM Financial's included.");

    expect(row(rows, "claims").label).toBe("Plus net debt less finance receivables, and other claims");
    const claims = cell(rows, "claims");
    expect(termsOf(claims).map((t) => `${t.op ?? ""}${t.label} ${t.display}`)).toEqual([
      "Consolidated debt 128,743",
      "−GM Financial's receivables 91,432",
      "−Cash and short-term investments 27,805",
      "+Noncontrolling interests 1,712",
      "+Pension deficit 4,496",
      "−Equity-method stakes 5,379",
    ]);
    expect(worked(termsOf(claims))).toBe(Math.round(claims.value!));
    expect(Math.round(claims.value!)).toBe(10335);
    expect(formula(claims)).toContain("Consolidated debt less GM Financial's receivables");
    expect(formula(claims)).toContain("pension deficit, less equity-method stakes");

    // Enterprise value is equity market value plus the claims row: not the DCF's net debt.
    const ev = cell(rows, "enterpriseValue");
    expect(termsOf(ev).map((t) => t.label)).toEqual(["Equity market value", "Consolidated net debt and other claims"]);
    expect(ev.value).toBeCloseTo(cell(rows, "marketValue").value! + claims.value!, 6);
    expect(formula(ev)).toContain("It does not use the DCF's net debt.");
  });

  it("says when GM Financial's receivables were not taken off, and the sum still adds up", async () => {
    // Receivables read at another date than the balance sheet's do not come off (industrialDebt).
    companies.GM!.date = "2026-06-30";
    const { sheets } = overview(await workspace("GM"));
    const rows = sheets.get("overview-figures");
    expect(row(rows, "claims").label).toBe("Plus consolidated net debt and other claims");
    const claims = cell(rows, "claims");
    expect(formula(claims)).toContain("GM Financial's receivables are not taken off because they are unavailable at this balance sheet's date");
    expect(termsOf(claims).map((t) => t.label)).not.toContain("GM Financial's receivables");
    expect(worked(termsOf(claims))).toBe(Math.round(claims.value!));
    expect(Math.round(claims.value!)).toBe(10335 + 91432);
    expect(formula(cell(rows, "netDebt"))).toContain("GM Financial's receivables are not taken off");
    expect(formula(cell(rows, "netDebt"))).not.toContain("less GM Financial's receivables");
    const comps = render(await workspace("GM"), createElement(CompsTab)).sheets;
    const subject = cell(comps.get("comps-figures"), "figures-subject", 4);
    expect(formula(subject)).toContain("GM Financial's receivables are not taken off");
    expect(worked(termsOf(subject))).toBe(101767);
    // The DCF's industrial net debt does not use the receivables at all.
    expect(Math.round(cell(rows, "netDebt").value!)).toBe(-7575);
  });

  it("separates the entered net debt from the filed starting value even for a small edit", async () => {
    const data = await workspace("GM");
    data.defaults.dcf.netDebt += 0.25;
    const rows = overview(data).sheets.get("overview-figures");
    const net = cell(rows, "netDebt");
    expect(formula(net)).toContain("net debt you entered");
    expect(formula(net)).toContain("starting value");
    expect(termsOf(net)[0]).toMatchObject({ label: "Net debt entered", form: "input" });
    for (const key of ["leverage", "claims", "enterpriseValue"]) {
      expect(formula(cell(rows, key))).not.toContain("the industrial business's own");
    }
  });

  it("shows the subject's complete claims and equity bridge only on its own Comps tab", async () => {
    const data = await workspace("GM");
    const { sheets } = render(data, createElement(CompsTab));
    const subject = cell(sheets.get("comps-figures"), "figures-subject", 4);
    expect(formula(subject)).toContain("less GM Financial's receivables");
    expect(worked(termsOf(subject))).toBe(10335);
    expect(subject.value).toBe(10335);
    const ev = cell(sheets.get("comps-peers"), "subject", 2);
    expect(formula(ev)).toContain(formula(subject));
    expect(ev.value).toBeCloseTo(cell(sheets.get("comps-peers"), "subject", 1).value! + 10335, 6);
    const equity = cell(sheets.get("comps-implied"), "evRevenue-equity", 1);
    expect(formula(equity)).toContain("pension deficit");
    expect(formula(equity)).toContain("less equity-method stakes");
    expect(termsOf(equity)[1]).toMatchObject({ label: "Net debt and other claims", display: "10,335", op: "−" });
    const peer = cell(sheets.get("comps-figures"), "figures-CAT", 4);
    expect(formula(peer)).not.toContain("receivables");
    expect(termsOf(peer)).toEqual([]);
  });

  it("adds long-term investments counted as cash to the DCF's tape, which still adds up", async () => {
    const data = await workspace("GM");
    const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
    const base = netDebtAsValued(financials, data.defaults);
    const counted = netDebtAsValued(financials, { ...data.defaults, investmentsAsCash: true, dcf: { ...data.defaults.dcf, otherAdjustments: 125 } });
    expect(counted.arm).toBe("GM Financial");
    expect(counted.value).toBeCloseTo(base.value - (data.defaults.investmentsAsCash ? 125 - data.defaults.dcf.otherAdjustments : 125), 6);
    expect(counted.terms!.map((t) => t.label)).toEqual(["Industrial debt", "Industrial cash", "Long-term investments"]);
    expect(counted.terms!.at(-1)?.form).toBe("input");
    expect(worked(counted.terms!)).toBe(Math.round(counted.value));
    expect(counted.formula).toContain("your assumption for long-term investments counted as cash");
  });
});

describe("The DCF names which margin each figure is", () => {
  it("explains the deduction even when an override puts the DCF above the shared margin", async () => {
    const data = await workspace("GM");
    data.defaults = setOverride(data.defaults, "dcf", "otherOpexPercent", 0, 0.75);
    const shared = render(data, createElement(FinancialsTab));
    const margin = cell(shared.sheets.get("assumptions-shared"), "ebitdaMargin");
    const { text, sheets } = dcf(data);
    const projection = cell(sheets.get("dcf-projection-base"), "ebitdaMargin");
    expect(percent(margin.value!)).toBe("13.1%");
    expect(percent(projection.value!)).toBe("20.7%");
    expect(formula(margin)).toContain("from its own operating assumptions");
    expect([text, formula(margin), formula(projection)].join(" ")).not.toMatch(/below the consolidated|margin is lower/);
  });

  it("titles the consolidated opening margin and the DCF's own, the latter the projection's first year", async () => {
    const data = await workspace("GM");
    const { text, sheets } = dcf(data);
    const assumptions = sheets.get("assumptions-dcf");
    const projection = sheets.get("dcf-projection-base");
    expect(row(assumptions, "ebitdaMargin").label).toBe("EBITDA margin, consolidated");
    expect(row(assumptions, "ebitda").label).toBe("EBITDA, consolidated");
    expect(formula(cell(assumptions, "ebitdaMargin"))).toContain("The DCF subtracts GM Financial's EBITDA from its own operating assumptions each year.");
    expect(row(projection, "ebitda").label).toBe("EBITDA without finance arm");
    expect(row(projection, "ebitdaMargin").label).toBe("Margin without finance arm");

    const consolidated = cell(assumptions, "ebitdaMargin").value!;
    const own = cell(projection, "ebitdaMargin").value!;
    const share = evaluate(adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments), data.quote, data.defaults).financeArm!.ebitdaShare;
    // The DCF's margin is the consolidated one less GM Financial's EBITDA as a share of revenue.
    expect(own).toBeCloseTo(consolidated - share, 9);
    expect(formula(cell(projection, "ebitdaMargin"))).toContain(`The DCF subtracts GM Financial's EBITDA at ${percent(share)} of revenue`);
    expect(text).toContain(`The opening consolidated EBITDA margin is ${percent(consolidated)}; without GM Financial's EBITDA, the DCF's is ${percent(own)}.`);
    expect(text).not.toContain("The opening EBITDA margin is");
    expect(text).toContain("To estimate industrial cash flow, GM Financial's EBITDA");
    expect(text).toContain("The DCF measures its EBITDA margin against consolidated revenue.");
    expect(text).not.toMatch(/Financial's's|Services's/);

    const reverse = sheets.get("dcf-reverse-base");
    expect(row(reverse, "impliedMargin").label).toBe("EBITDA margin without finance arm");
    expect(formula(cell(reverse, "impliedMargin"))).toContain("As in the DCF, GM Financial's EBITDA is taken out and the margin is measured against consolidated revenue.");
  });

  it.each(["GM", "DE", "CAT"] as const)("exports %s with legible labels and a wrapped bridge", async (ticker) => {
    const data = await workspace(ticker);
    const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
    const results = evaluate(financials, data.quote, data.defaults);
    const price = data.quote?.price ?? null;
    const subject = { ...peerFigures(financials, data.company.identity.name, "LTM", price), ticker };
    const book = buildWorkbook({ ...data, inputs: data.defaults, results, subject, comps: compsFor(subject, data.defaults, data.peerSeed ?? {}),
      precedents: precedentsFor(subject, data.defaults.deals, price, data.defaults.investmentsAsCash), appName: "DeepValue", generatedOn: "2026-12-22", savedData: true });
    const sheet = findSheet(book, SHEET.dcf);
    const label = (at: number) => String(sheet.cells.get(`A${at}`)?.value ?? "");
    const armName = { GM: "GM Financial's", CAT: "Cat Financial's", DE: "Financial Services'" }[ticker];
    expect(label(DCF_ROW.projectionSection)).toBe(`Projection, ${armName} EBITDA and D&A taken out (the arm's shares of revenue, column C)`);
    expect(label(DCF_ROW.otherAdjustments)).toContain(results.financeArm!.arm);
    expect(sheet.cells.get("A84")?.style).toMatchObject({ wrap: true, span: 2 });
    expect(label(DCF_ROW.otherAmount)).toBe("Less: other costs and the arm's EBITDA");
    expect(label(DCF_ROW.ebitda)).toBe("EBITDA without finance arm");
    expect(label(DCF_ROW.ebitdaMargin)).toBe("Margin without finance arm");
    expect(label(DCF_ROW.daAmount)).toBe("Less: D&A without the arm's D&A");
    expect(label(DCF_ROW.baseMargin)).toBe("Base EBITDA margin, consolidated");
    expect(label(DCF_ROW.netDebt)).toBe("Less: net debt (industrial business)");
    for (const at of [DCF_ROW.otherAmount, DCF_ROW.ebitda, DCF_ROW.ebitdaMargin, DCF_ROW.daAmount, DCF_ROW.baseMargin, DCF_ROW.netDebt]) {
      expect(label(at).length).toBeLessThan(sheet.widths[0]!);
    }
    expect([...sheet.cells.values()].map((c) => String(c.value ?? "")).join(" ")).not.toMatch(/Financial's's|Services's/);
  });
});

it("reconciles Caterpillar's two bases on frozen statements", async () => {
  const data = await workspace("CAT");
  const rows = overview(data).sheets.get("overview-figures");
  expect(worked(termsOf(cell(rows, "netDebt")))).toBe(3383);
  expect(worked(termsOf(cell(rows, "claims")))).toBe(45201 - 25453 - 7929);
  expect(formula(cell(rows, "claims"))).toContain("Cat Financial's receivables");
  const { sheets, text } = dcf(data);
  expect(text).toContain("Cat Financial's EBITDA");
  expect(row(sheets.get("dcf-summary"), "netDebt").label).toBe("Less: net debt (industrial business)");
  expect(row(sheets.get("dcf-projection-base"), "ebitdaMargin").label).toBe("Margin without finance arm");
});

describe("Deere's arm, whose name ends in an s", () => {
  it("names Financial Services' EBITDA and receivables, and its sums add up", async () => {
    const data = await workspace("DE");
    const { sheets } = overview(data);
    const rows = sheets.get("overview-figures");
    expect(row(rows, "netDebt").label).toBe("Net debt in the DCF (industrial business)");
    expect(worked(termsOf(cell(rows, "netDebt")))).toBe(Math.round(cell(rows, "netDebt").value!));
    expect(row(rows, "claims").label).toBe("Plus net debt less finance receivables, and other claims");
    expect(worked(termsOf(cell(rows, "claims")))).toBe(Math.round(cell(rows, "claims").value!));
    expect(cell(rows, "netDebt").value).not.toBeCloseTo(cell(rows, "claims").value!, 0);

    const { text, sheets: dcfSheets } = dcf(data);
    expect(row(dcfSheets.get("dcf-projection-base"), "ebitdaMargin").label).toBe("Margin without finance arm");
    expect(text).toContain("To estimate industrial cash flow, Financial Services' EBITDA");
    expect(text).not.toContain("Services's");
  });
});

describe("a company without a captive finance arm", () => {
  it("keeps its Overview and DCF words", async () => {
    const data = await workspace("CMI");
    const { sheets } = overview(data);
    const rows = sheets.get("overview-figures");
    expect(row(rows, "ebitdaMargin").label).toBe("EBITDA margin before adjustments");
    expect(formula(cell(rows, "ebitdaMargin"))).toBe("EBITDA ÷ revenue.");
    expect(row(rows, "netDebt").label).toBe("Net debt");
    expect(formula(cell(rows, "netDebt"))).toMatch(/: the net debt the DCF's equity bridge takes off and the enterprise value below adds\.$/);
    expect(row(rows, "leverage").label).toBe("Net debt / adjusted EBITDA");
    expect(row(rows, "claims").label).toMatch(/^Plus net debt(?: \(long-term investments not counted as cash\))?, noncontrolling interests and preferred stock$/);
    expect(termsOf(cell(rows, "enterpriseValue")).map((t) => t.label)).toEqual(["Equity market value", "Net debt and other claims"]);

    const { text, sheets: dcfSheets } = dcf(data);
    expect(row(dcfSheets.get("assumptions-dcf"), "ebitdaMargin").label).toBe("EBITDA margin");
    expect(row(dcfSheets.get("dcf-projection-base"), "ebitdaMargin").label).toBe("EBITDA margin");
    expect(text).toMatch(/The opening EBITDA margin is \d+\.\d%\./);
    expect(text).not.toMatch(/consolidated|industrial business/);
  });
});
