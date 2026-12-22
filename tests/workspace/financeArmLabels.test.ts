// =============================================================================
// A consolidated captive's pages show two net debts and two margins on different bases, on purpose: the DCF takes the
// industrial business's own debt and cash (netDebtAsValued) and its margins are without the finance arm's EBITDA, while
// the enterprise value at the market price takes the comparables' consolidated net debt less the arm's receivables
// (captiveMarketClaims) and the operating assumptions are the consolidated company's. Every such figure names its basis,
// each printed sum adds up to the figure beside it, and a company without a captive finance arm keeps its words.
//
// Fixed inputs, so a weekly data release moves nothing checked here: GM's and Deere's Dec 11 saved statements
// (tests/fixtures/dec11) and their finance arms' figures as committed at d820e01c (tests/fixtures/finance-arms.json),
// in place of src/data/reference/lens-figures.json and finance-receivables.json. Deere's saved data may be withheld by a
// filing hold; assembleWorkspace applies none, so its page is checked as it shows once a hold ends.
// =============================================================================

import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import receivablesFile from "@/data/reference/finance-receivables.json";
import { OverviewTab } from "@/components/tabs/OverviewTab";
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

async function workspace(ticker: "GM" | "DE" | "CMI"): Promise<WorkspaceData> {
  const { financials, quote } = dec11Snapshot(ticker);
  return assembleWorkspace(financials, quote, { financials: "fixture", prices: "fixture", demoFinancials: true, demoPrices: true });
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
    expect(formula(net)).toContain("the net debt the DCF's equity bridge takes off");
    expect(formula(net)).toContain("leaves GM Financial's debt and cash out and adds GM Financial at its price to book");
    expect(formula(net)).toContain("consolidated net debt less GM Financial's receivables");
    expect(formula(net)).not.toContain("the enterprise value below adds the same figure");

    expect(row(rows, "leverage").label).toBe("Net debt in the DCF / consolidated adjusted EBITDA");
    expect(formula(cell(rows, "leverage"))).toContain("the industrial business's own, ÷ adjusted EBITDA, which is the consolidated company's, GM Financial's included");
    expect(row(rows, "ebitdaMargin").label).toBe("EBITDA margin before adjustments, consolidated");
    expect(formula(cell(rows, "ebitdaMargin"))).toBe("EBITDA ÷ revenue, both the consolidated company's, GM Financial's included.");

    expect(row(rows, "claims").label).toBe("Plus consolidated net debt less GM Financial's receivables, and other claims");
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
    expect(formula(claims)).toContain("Consolidated debt less GM Financial's receivables, which its borrowing funds");
    expect(formula(claims)).toContain("The DCF's net debt above is the industrial business's own instead.");

    // Enterprise value is equity market value plus the claims row: not the DCF's net debt.
    const ev = cell(rows, "enterpriseValue");
    expect(termsOf(ev).map((t) => t.label)).toEqual(["Equity market value", "Consolidated net debt and other claims"]);
    expect(ev.value).toBeCloseTo(cell(rows, "marketValue").value! + claims.value!, 6);
    expect(formula(ev)).toContain("It does not use the DCF's net debt, which is the industrial business's own.");
  });

  it("says when GM Financial's receivables were not taken off, and the sum still adds up", async () => {
    // Receivables read at another date than the balance sheet's do not come off (industrialDebt).
    companies.GM!.date = "2026-06-30";
    const { sheets } = overview(await workspace("GM"));
    const rows = sheets.get("overview-figures");
    expect(row(rows, "claims").label).toBe("Plus consolidated net debt, and other claims");
    const claims = cell(rows, "claims");
    expect(formula(claims)).toContain("GM Financial's receivables are not taken off: they were not read at this balance sheet's date");
    expect(termsOf(claims).map((t) => t.label)).not.toContain("GM Financial's receivables");
    expect(worked(termsOf(claims))).toBe(Math.round(claims.value!));
    expect(Math.round(claims.value!)).toBe(10335 + 91432);
    // The DCF's industrial net debt does not use the receivables at all.
    expect(Math.round(cell(rows, "netDebt").value!)).toBe(-7575);
  });

  it("adds long-term investments counted as cash to the DCF's tape, which still adds up", async () => {
    const data = await workspace("GM");
    const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
    const base = netDebtAsValued(financials, data.defaults);
    const counted = netDebtAsValued(financials, { ...data.defaults, investmentsAsCash: true, dcf: { ...data.defaults.dcf, otherAdjustments: 125 } });
    expect(counted.arm).toBe("GM Financial");
    expect(counted.value).toBeCloseTo(base.value - (data.defaults.investmentsAsCash ? 125 - data.defaults.dcf.otherAdjustments : 125), 6);
    expect(counted.terms!.map((t) => t.label)).toEqual(["Industrial debt", "Industrial cash", "Long-term investments"]);
    expect(worked(counted.terms!)).toBe(Math.round(counted.value));
    expect(counted.formula).toMatch(/^The industrial business's own debt less its own cash, and less long-term investments counted as cash:/);
  });
});

describe("GM's DCF names which margin each figure is", () => {
  it("titles the consolidated opening margin and the DCF's own, the latter the projection's first year", async () => {
    const data = await workspace("GM");
    const { text, sheets } = dcf(data);
    const assumptions = sheets.get("assumptions-dcf");
    const projection = sheets.get("dcf-projection-base");
    expect(row(assumptions, "ebitdaMargin").label).toBe("EBITDA margin, consolidated");
    expect(row(assumptions, "ebitda").label).toBe("EBITDA, consolidated");
    expect(formula(cell(assumptions, "ebitdaMargin"))).toContain("The consolidated company's, GM Financial's included: the DCF takes GM Financial's EBITDA out of each year, so its margin is lower.");
    expect(row(projection, "ebitda").label).toBe("EBITDA without GM Financial's");
    expect(row(projection, "ebitdaMargin").label).toBe("EBITDA margin without GM Financial's EBITDA");

    const consolidated = cell(assumptions, "ebitdaMargin").value!;
    const own = cell(projection, "ebitdaMargin").value!;
    const share = evaluate(adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments), data.quote, data.defaults).financeArm!.ebitdaShare;
    // The DCF's margin is the consolidated one less GM Financial's EBITDA as a share of revenue.
    expect(own).toBeCloseTo(consolidated - share, 9);
    expect(formula(cell(projection, "ebitdaMargin"))).toContain(`below the consolidated margin in the operating assumptions by ${percent(share)} of revenue`);
    expect(text).toContain(`The opening consolidated EBITDA margin is ${percent(consolidated)}; without GM Financial's EBITDA, the DCF's is ${percent(own)}.`);
    expect(text).not.toContain("The opening EBITDA margin is");
    expect(text).toContain("To estimate industrial cash flow, GM Financial's EBITDA");
    expect(text).toContain("EBITDA and the EBITDA margin here are below the consolidated figures in the assumptions above.");
    expect(text).not.toMatch(/Financial's's|Services's/);

    const reverse = sheets.get("dcf-reverse-base");
    expect(row(reverse, "impliedMargin").label).toBe("EBITDA margin without GM Financial's EBITDA");
    expect(formula(cell(reverse, "impliedMargin"))).toContain("As in the DCF, GM Financial's EBITDA is taken out and the margin is measured against consolidated revenue.");
  });

  it("exports the same bases, each label inside its column", async () => {
    const data = await workspace("GM");
    const financials = adjustedFinancials(toHistoricalFinancials(data.company), data.defaults.ebitdaAdjustments);
    const results = evaluate(financials, data.quote, data.defaults);
    const price = data.quote?.price ?? null;
    const subject = { ...peerFigures(financials, data.company.identity.name, "LTM", price), ticker: "GM" };
    const book = buildWorkbook({ ...data, inputs: data.defaults, results, subject, comps: compsFor(subject, data.defaults, data.peerSeed ?? {}),
      precedents: precedentsFor(subject, data.defaults.deals, price, data.defaults.investmentsAsCash), appName: "DeepValue", generatedOn: "2026-12-22", savedData: true });
    const sheet = findSheet(book, SHEET.dcf);
    const label = (at: number) => String(sheet.cells.get(`A${at}`)?.value ?? "");
    expect(label(DCF_ROW.projectionSection)).toBe("Projection, GM Financial's EBITDA and D&A taken out (the arm's shares of revenue, column C)");
    expect(label(DCF_ROW.otherAmount)).toBe("Less: other costs and the arm's EBITDA");
    expect(label(DCF_ROW.ebitda)).toBe("EBITDA without the arm's");
    expect(label(DCF_ROW.ebitdaMargin)).toBe("EBITDA margin without the arm's EBITDA");
    expect(label(DCF_ROW.daAmount)).toBe("Less: D&A without the arm's D&A");
    expect(label(DCF_ROW.baseMargin)).toBe("Base EBITDA margin, consolidated");
    expect(label(DCF_ROW.netDebt)).toBe("Less: net debt of the industrial business");
    for (const at of [DCF_ROW.otherAmount, DCF_ROW.ebitda, DCF_ROW.ebitdaMargin, DCF_ROW.daAmount, DCF_ROW.baseMargin, DCF_ROW.netDebt]) {
      expect(label(at).length).toBeLessThan(sheet.widths[0]!);
    }
    expect([...sheet.cells.values()].map((c) => String(c.value ?? "")).join(" ")).not.toMatch(/Financial's's|Services's/);
  });
});

describe("Deere's arm, whose name ends in an s", () => {
  it("names Financial Services' EBITDA and receivables, and its sums add up", async () => {
    const data = await workspace("DE");
    const { sheets } = overview(data);
    const rows = sheets.get("overview-figures");
    expect(row(rows, "netDebt").label).toBe("Net debt in the DCF (industrial business)");
    expect(worked(termsOf(cell(rows, "netDebt")))).toBe(Math.round(cell(rows, "netDebt").value!));
    expect(row(rows, "claims").label).toBe("Plus consolidated net debt less Financial Services' receivables, and other claims");
    expect(worked(termsOf(cell(rows, "claims")))).toBe(Math.round(cell(rows, "claims").value!));
    expect(cell(rows, "netDebt").value).not.toBeCloseTo(cell(rows, "claims").value!, 0);

    const { text, sheets: dcfSheets } = dcf(data);
    expect(row(dcfSheets.get("dcf-projection-base"), "ebitdaMargin").label).toBe("EBITDA margin without Financial Services' EBITDA");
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
