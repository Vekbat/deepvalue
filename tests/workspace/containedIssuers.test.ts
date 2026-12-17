// Plan P4 acceptance, on the surfaces: the synthetic week in which Progressive fails a check it passed and one operating
// issuer changes method (tests/helpers/containmentWeek.ts) publishes with exactly those two withheld. Each shows its last
// published value and the reason it is withheld on the company page, the Terminal and the workbook, and no value this
// week's model gives. The register is the one the stage writes for that week, applied as a caller's register, so these
// run on the committed data and on the `npm run market:rehearse` tree alike, and beside anything the committed register
// already holds, Progressive included (review of 7290d3c3). The two issuers' last published values are set a fifth below
// what the model computes now, so a surface that showed the current value would fail (Gemini G4).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { resolveDataSources } from "@/data/sources";
import {
  containmentText, filingHold, heldFor, heldValuation, holdExpiry, holdNote, holdReason, holdSummary, publishedRow, type FilingRegister,
} from "@/data/universe/filingHolds";
import { buildWorkbook, SHEET } from "@/export/build";
import { buildInsurerWorkbook, INSURER_SHEET } from "@/export/kinds/insurer";
import { insurerExportInput } from "@/export/kinds/buttonInputs";
import { findSheet, shown, type WorkbookModel } from "@/export/model";
import { OverviewTab } from "@/components/tabs/OverviewTab";
import { MemoTab } from "@/components/tabs/MemoTab";
import { KindWorkspace } from "@/components/workspace/KindWorkspace";
import { Workspace } from "@/components/workspace/Workspace";
import { WorkspaceProvider, type WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import { adjustedFinancials } from "@/workspace/adjustments";
import { toHistoricalFinancials } from "@/data/model";
import { perShare } from "@/workspace/format";
import { loadCompany } from "@/workspace/load";
import { evaluate } from "@/workspace/model";
import { peerFigures } from "@/workspace/peers";
import { compsFor, precedentsFor } from "@/workspace/relative";
import { specFor } from "@/workspace/kinds";
import type { KindWorkspaceData } from "@/workspace/kinds/data";
import { Inspector } from "@/terminal/Inspector";
import type { ScreenRow } from "@/terminal/catalog";
import { reviewSummary } from "@/terminal/reviewSummary";
import { acceptanceWeek, published, session } from "../helpers/containmentWeek";
import { modelSnapshot } from "../helpers/modelData";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
  usePathname: () => "/company/test",
  useSearchParams: () => new URLSearchParams(),
}));

const source = resolveDataSources({ DATA_MODE: "demo" });
const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("'", "&#x27;").replaceAll('"', "&quot;");
const cell = (book: WorkbookModel, sheet: string, at: string) => shown(findSheet(book, sheet).cells.get(at));
const texts = (book: WorkbookModel, sheet: string) => [...findSheet(book, sheet).cells.values()].map((c) => String(shown(c) ?? ""));
/** Every per-share figure a page shows, as it formats one ("$1,234.56"). */
const figures = (html: string) => new Set(html.match(/(?:US)?\$\s?\d{1,3}(?:,\d{3})*\.\d{2}/g) ?? []);
/** A page without its hold notice: the only place the value last published may appear. */
const outsideNotice = (html: string) => html.replace(/<section[^>]*data-filing-hold="[^"]*"[\s\S]*?<\/section>/g, "");

/** Each sheet's cells that show `value`: as a per-share figure in text, or as a number equal to it to the cent. */
const showing = (book: WorkbookModel, value: number) => book.sheets.flatMap((sheet) => [...sheet.cells.entries()].flatMap(([at, c]) => {
  const v = shown(c);
  return (typeof v === "number" ? Math.abs(v - value) < 0.005 : String(v ?? "").includes(perShare(value))) ? [sheet.name + "!" + at] : [];
}));
/** The cells that show a hold's last published value, each of which states it as the value last published. */
function statedAt(book: WorkbookModel, hold: { held: FilingRegister["issuers"][number]["held"] }) {
  const cells = showing(book, hold.held!.value!);
  for (const at of cells) {
    const [sheet, ref] = at.split("!");
    expect(String(shown(findSheet(book, sheet).cells.get(ref))), at).toContain(heldValuation(hold.held));
  }
  return cells;
}
/** A held value set apart from this week's: a fifth below it, to the cent. */
const apart = (held: NonNullable<FilingRegister["issuers"][number]["held"]>, current: number) => {
  const value = Math.round(current * 80) / 100;
  return { ...held, value, gap: held.price ? value / held.price - 1 : held.gap };
};

const inspect = (row: ScreenRow, register: FilingRegister) => renderToStaticMarkup(createElement(Inspector, {
  row, version: "test", filingsTrace: 0, field: "price", trace: 0, date: session, names: {}, cases: [], star: false,
  saveCase: vi.fn(), toggle: vi.fn(), register,
}));

describe("the acceptance week's two contained issuers", async () => {
  const week = await acceptanceWeek();
  const { changer } = week;
  const models = (await modelSnapshot()).rows;
  /** Each issuer's value this week, as the Terminal's model computes it. */
  const current = (ticker: string) => {
    const value = models.find((r) => r.ticker === ticker)!.value;
    if (value === null || !Number.isFinite(value)) throw new Error(ticker + " has no current value to keep apart");
    return value;
  };
  const register: FilingRegister = {
    ...(week.register as FilingRegister),
    issuers: (week.register as FilingRegister).issuers.map((i) => [changer, "PGR"].includes(i.ticker) ? { ...i, held: apart(i.held!, current(i.ticker)) } : i),
  };

  it("publishes every other issuer unchanged", () => {
    const contained = register.issuers.filter((i) => i.checks?.length).map((i) => i.ticker);
    expect(contained).toEqual(expect.arrayContaining([changer, "PGR"]));
    // Any other contained issuer is carried from the published register, with its checks unchanged.
    for (const ticker of contained.filter((t) => t !== changer && t !== "PGR"))
      expect(register.issuers.find((i) => i.ticker === ticker)!.checks).toEqual(published.issuers.find((i) => i.ticker === ticker)!.checks);
    for (const row of models) if (!contained.includes(row.ticker) && !filingHold(row.ticker, register))
      expect(publishedRow(row, filingHold(row.ticker, register))).toBe(row);
  });

  describe("the operating issuer whose method changed", async () => {
    const hold = filingHold(changer, register)!;
    const loaded = await loadCompany(changer, source, { register });
    if (!loaded.ok || loaded.kind !== "operating") throw new Error(changer + " did not open as an operating company");
    const data = loaded.data as WorkspaceData;
    const { company, quote, defaults, peerSeed } = data;
    const price = quote?.price ?? null;
    const financials = adjustedFinancials(toHistoricalFinancials(company), defaults.ebitdaAdjustments);
    const results = evaluate(financials, quote, defaults);
    const subject = { ...peerFigures(financials, company.identity.name, "LTM", price), ticker: changer };
    const comps = compsFor(subject, defaults, peerSeed ?? {});
    const precedents = precedentsFor(subject, defaults.deals, price, defaults.investmentsAsCash);
    const book = buildWorkbook({ ...data, quote, defaults, inputs: defaults, results, subject, comps, precedents, appName: "DeepValue",
      generatedOn: session, savedData: true });
    const render = (tab: "overview" | "memo") => {
      const props = { data, children: tab === "overview" ? createElement(OverviewTab, { onOpen: () => {} }) : createElement(MemoTab) };
      return renderToStaticMarkup(createElement(WorkspaceProvider, props));
    };
    const reason = containmentText(hold.checks![0]);
    const now = current(changer);

    it("withholds it on the company page with the reason, and leads with the hold", () => {
      // The register never held it before (methodChanger), so the method change is its only check.
      expect(hold.checks).toEqual([{ kind: "method", subject: "method", from: week.from, to: week.to, since: session }]);
      expect(perShare(hold.held!.value!)).not.toBe(perShare(now));
      expect(reason).toBe("The model changed its valuation method from " + week.from + " to " + week.to + " at the " +
        new Date(session + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) + " run.");
      expect(data.lens?.filingHold).toEqual(hold);
      expect(data.lens?.withheld).toContain(holdReason(hold));
      const overview = render("overview");
      expect(overview).toContain('data-filing-hold="' + changer + '"');
      expect(overview).toContain('data-contained="' + changer + '"');
      expect(overview).toContain("Valuation held at last published values");
      expect(overview).toContain(escape(heldValuation(hold.held)));
      expect(overview).toContain(escape(reason));
      expect(overview).toContain(escape(holdExpiry(hold)));
      expect(overview).toContain("No new valuation is published until a later weekly run&#x27;s checks pass for it.");
      expect(overview).not.toContain(perShare(now));
      // Nothing waits on a filing, and no filed-statements note contradicts the hold.
      expect(overview).not.toContain("awaiting SEC review");
      expect(overview).not.toContain("Values use the filed statements");
      expect(overview).not.toContain("data-filed-release");
      // The hold leads the page.
      const lead = overview.indexOf('data-filing-hold="');
      expect(lead).toBeGreaterThan(-1);
      expect(overview.slice(0, lead)).not.toMatch(/\$\d/);
    });

    it("shows no value per share on any valuation view, outside the notice's last published value", () => {
      const views = ["overview", "dcf", "lbo", "comps", "precedents"].map((view) =>
        renderToStaticMarkup(createElement(Workspace, { data, initialView: view as never })));
      for (const html of views) {
        expect(html).toContain('data-filing-hold="' + changer + '"');
        // Not even inside the notice: the only value per share it states is the one last published.
        expect(html).not.toContain(perShare(now));
        expect(html).not.toContain('data-cell-id="dcf/perShare');
        for (const figure of figures(outsideNotice(html))) {
          // The share price and its range may appear; no estimate may.
          const market = [quote!.price, quote?.yearLow, quote?.yearHigh].filter((v): v is number => typeof v === "number").map(perShare);
          expect(market, figure).toContain(figure.replace(/^US/, ""));
        }
      }
      for (const view of ["dcf", "lbo", "comps", "precedents"])
        expect(renderToStaticMarkup(createElement(Workspace, { data, initialView: view as never })))
          .toMatch(new RegExp("withheld pending model review"));
    });

    it("names the model review in the brief and writes no memo", () => {
      const memo = render("memo");
      expect(memo).toContain(escape(company.identity.name) + "&#x27;s valuation is withheld pending model review");
      expect(memo).toContain("The model cannot support a base case while the weekly model review is unresolved.");
      expect(memo).toContain("No custom memo is written while the valuation is withheld pending model review.");
      expect(memo).not.toMatch(/DCF value per share|Value per share on|base case DCF gives/);
      expect(memo).not.toContain(perShare(now));
    });

    it("states the same reason on the workbook's Cover and in its notes, and exports no current value", () => {
      expect(book.sheets.map((s) => s.name)).toEqual([SHEET.cover, SHEET.assumptions, SHEET.financials, SHEET.notes]);
      expect(cell(book, SHEET.cover, "A3")).toBe("Valuation withheld. " + data.lens!.withheld);
      expect(String(cell(book, SHEET.cover, "A3"))).toContain(reason);
      expect(String(cell(book, SHEET.cover, "A3"))).toContain(heldValuation(hold.held));
      expect(["B5", "C5", "D5", "B12"].map((at) => cell(book, SHEET.cover, at))).toEqual(["Withheld", "Withheld", "Withheld", "Withheld"]);
      const notes = texts(book, SHEET.notes);
      expect(notes).toContain("Valuation withheld pending model review");
      expect(notes).toContain("Model review: " + reason);
      expect(notes.join(" ")).toContain(holdExpiry(hold));
      const cover = texts(book, SHEET.cover).join(" ");
      expect(cover).toContain("Sources, why the valuation is withheld, and what to know about this company's data.");
      expect(cover).not.toContain("filing awaiting review");
      // No cell shows this week's value, or the value the synthetic week moved it to; the Cover shows the one last published.
      expect(showing(book, now)).toEqual([]);
      expect(showing(book, week.week.next.headlines.find((h) => h.ticker === changer)!.value!)).toEqual([]);
      expect(statedAt(book, hold)).toContain(SHEET.cover + "!A3");
    });

    it("publishes a Terminal row with no current value, and the Inspector names the reason", () => {
      const model = models.find((r) => r.ticker === changer)!;
      const row = publishedRow(model, hold);
      expect(row).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(hold) });
      expect(row.note!.startsWith("Valuation withheld. Pending model review. " + heldValuation(hold.held))).toBe(true);
      expect(row.note).toContain(reason);
      expect(reviewSummary(row, register)).toBe(holdSummary(hold));
      expect(holdSummary(hold)).toMatch(/ pending model review \(a method change\)\.$/);
      const html = inspect(row, register);
      expect(html).toContain("Valuation withheld. Pending model review.");
      expect(html).toContain("data-contained-reasons");
      expect(html).toContain(escape(reason));
      expect(html).toContain(escape(holdExpiry(hold)));
      expect(html).not.toContain("Awaiting SEC review");
      expect(html).not.toContain("dv-base-chart");
      // This week's model value never appears: the row fed in carries it, and the held value differs from it.
      expect(model.value).toBe(now);
      expect(html).not.toContain(perShare(now));
      expect(JSON.stringify(row)).not.toContain(String(now));
      expect(html).toContain(perShare(hold.held!.value!));
      expect(html).not.toContain(perShare(week.week.next.headlines.find((h) => h.ticker === changer)!.value!));
    });
  });

  describe("Progressive", async () => {
    const hold = filingHold("PGR", register)!;
    const loaded = await loadCompany("PGR", source, { register });
    if (!loaded.ok || loaded.kind !== "insurer") throw new Error("PGR did not open as an insurer");
    const data = loaded.data as KindWorkspaceData;
    const spec = specFor(data.kind);
    const results = spec.evaluate(data.company, data.quote, data.defaults.settings, data.context);
    const page = { kind: data.kind, company: data.company, quote: data.quote, results, context: data.context, notes: data.defaults.notes,
      defaults: data.defaults, referenceNotes: data.referenceNotes, sources: data.sources, filingHold: data.filingHold, filedReleases: data.filedReleases };
    const render = (view: string) => renderToStaticMarkup(createElement(KindWorkspace, { data, initialView: view }));
    // This week's failed check, beside any the published register already holds Progressive for (an unread report).
    const failed = hold.checks!.find((c) => c.kind === "check" && c.subject === week.gate)!;
    const reason = containmentText(failed);
    const now = current("PGR");
    const pending = heldFor(hold);

    it("withholds it on the company page with the failed check named", () => {
      expect(failed).toEqual({ kind: "check", subject: week.gate, since: session });
      expect(hold.checks!.filter((c) => c !== failed)).toEqual(published.issuers.find((i) => i.ticker === "PGR")?.checks ?? []);
      expect(reason).toMatch(new RegExp("^The model has failed the .* \\(" + week.gate + "\\) check since the "));
      expect(data.filingHold).toEqual(hold);
      expect(perShare(hold.held!.value!)).not.toBe(perShare(now));
      expect(perShare(results.headline.perShare!)).toBe(perShare(now));
      for (const view of ["overview", "memo"]) {
        const html = render(view);
        expect(html).toContain('data-filing-hold="PGR"');
        expect(html).toContain('data-contained="PGR"');
        expect(html).toContain(escape(heldValuation(hold.held)));
        for (const check of hold.checks!) expect(html).toContain(escape(containmentText(check)));
        expect(html).toContain(escape(holdExpiry(hold)));
        expect(html).not.toContain("Values use the filed statements");
        expect(html, view).not.toContain(perShare(now));
      }
      expect(render("overview")).toContain("Valuation withheld pending " + pending);
      expect(render("memo")).toContain("The valuation is withheld pending " + pending + ". No current value per share is stated until the hold ends.");
    });

    it("states the reason on the workbook's Cover and in its notes, and exports no current value", () => {
      const book = buildInsurerWorkbook(insurerExportInput(page as never, session));
      // The cover, the filed sheets and the sources: no sheet values the company.
      expect(book.sheets.map((s) => s.name)).toEqual([INSURER_SHEET.cover, INSURER_SHEET.lines, INSURER_SHEET.financials, INSURER_SHEET.notes]);
      expect(cell(book, INSURER_SHEET.cover, "A3")).toBe("Valuation withheld. " + holdReason(hold));
      expect(String(cell(book, INSURER_SHEET.cover, "A3"))).toContain(reason);
      expect(["B5", "C5", "D5", "B8"].map((at) => cell(book, INSURER_SHEET.cover, at))).toEqual(["Withheld", "Withheld", "Withheld", "Withheld"]);
      const notes = book.sheets.at(-1)!;
      const lines = [...notes.cells.values()].map((c) => String(shown(c) ?? ""));
      expect(lines).toContain("Valuation withheld pending " + pending);
      expect(lines).toContain("Model review: " + reason);
      // This week's model value appears nowhere; the value last published only where a cell states it as such.
      expect(showing(book, now)).toEqual([]);
      expect(statedAt(book, hold)).toContain(INSURER_SHEET.cover + "!A3");
    });

    it("publishes a Terminal row with no current value, and the Inspector names the check", () => {
      const model = models.find((r) => r.ticker === "PGR")!;
      expect(model.value).toBe(now);
      const row = publishedRow(model, hold);
      expect(row).toMatchObject({ state: "review", value: null, method: null, gap: null, note: holdNote(hold) });
      const html = inspect(row, register);
      expect(html).toContain(escape(reason));
      expect(html).toContain("Valuation withheld. Pending " + pending + ".");
      expect(html).toContain(perShare(hold.held!.value!));
      expect(html).not.toContain(perShare(now));
      expect(holdSummary(hold)).toMatch(/ model review \([^)]*\ba failed check\b[^)]*\)\.$/);
    });
  });
});
