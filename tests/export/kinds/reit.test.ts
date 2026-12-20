// The REIT workbook on every saved REIT as its page opens: the headline, whatever it leads with (net asset value,
// EV/EBITDA, or a fallback), recalculated to the app's; the sheets named and ordered as the operating workbook's; the
// inputs sourced; and a peer's multiple typed over moving the value as the engine's quartiles would.

import { median } from "../../helpers/specialist";
import { publishedPeers } from "../../helpers/publishedPeers";
import peers from "@/data/reference/kind-peer-figures.json";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { enterpriseRange } from "@/engines/reit";
import { evaluateWorkbook } from "@/export/formulas";
import { COVER_ROW, HEADLINE_CHECK_OFFSET } from "@/export/kinds/common";
import { buildReitWorkbook, NAV_ROW, REIT_SHEET } from "@/export/kinds/reit";
import { findSheet, setValue, shown, type WorkbookModel } from "@/export/model";
import { reitSpec, peerBasisNav, type ReitResults } from "@/workspace/kinds/reit";

vi.mock("server-only", () => ({}));
const { decemberMember, loadMember, membersOf, reitInput } = await import("./members");
type Member = Awaited<ReturnType<typeof loadMember>>;

const REITS = membersOf("reit");
const members = new Map<string, Member>();
beforeAll(async () => {
  for (const ticker of REITS) members.set(ticker, await loadMember("reit", ticker));
}, 60_000);

const navValue = (workbook: WorkbookModel, row: number): unknown => shown(findSheet(workbook, REIT_SHEET.nav).cells.get(`B${row}`));
const same = (actual: number, expected: number): void => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.max(Math.abs(expected), 1) * 1e-9);

describe("every saved REIT's workbook", () => {
  it("covers the 28 REITs", () => expect(REITS).toHaveLength(28));

  it.each(REITS)("%s: recalculates the app's headline on the value sheet and the cover, to zero difference", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildReitWorkbook(reitInput(m));
    expect(m.headline.perShare).not.toBeNull();
    same(navValue(workbook, NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live) as number, m.headline.perShare!);
    same(navValue(workbook, NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.difference) as number, 0);
    same(shown(findSheet(workbook, REIT_SHEET.cover).cells.get(`B${COVER_ROW.live}`)) as number, m.headline.perShare!);
    const results = m.results as ReitResults;
    const range = results.valuation.comps.priceToNav;
    if (range) {
      same(navValue(workbook, NAV_ROW.peerNav) as number, peerBasisNav(results)!);
      same(navValue(workbook, NAV_ROW.peerValue) as number, range.mid);
    } else expect(navValue(workbook, NAV_ROW.peerValue)).toBe("—");
    const nav = results.valuation.nav.perShare;
    if (nav !== null) same(navValue(workbook, NAV_ROW.navPerShare) as number, nav);
  });

  it.each(["December 8", "current"])("%s: uses conventional NAV once for ESS even if the selected cap changes", (period) => {
    const saved = members.get("ESS")!;
    const m = period === "current" ? saved : decemberMember(saved);
    const results = m.results as ReitResults;
    // Dollars in millions. In-place NOI minus G&A, net other assets and the
    // subject's 5% residential convention, before the peers' median P/NAV.
    const netOther = 210.654 + 72.059 + 1173.554 - 6605.814 - 724.917 - 7.13596572174;
    const basis = ((1363.569 - 130.165) / 0.05 + netOther) / 66.521457;
    // VMRK's merger makes its period incomparable. Rebuild the four-peer median.
    const p = publishedPeers(peers);
    const ratio = period === "current" ? median([p.MAA, p.UDR, p.CPT, p.INVH].map(x => x.figures.priceToNav)) : 0.6789589076068296;
    const expected = ratio * basis;
    if (period === "December 8") expect(expected).toBeCloseTo(191.75, 2);
    expect(results.valuation.comps.priceToNav!.statistics.count).toBe(4);
    same(results.valuation.comps.priceToNav!.statistics.median!, ratio);
    const at = reitSpec.evaluate(m.data.company, m.data.quote, { ...results.settings, capRate: 0.075 }, m.data.context);
    expect(at.valuation.nav.perShare).not.toBeCloseTo(results.valuation.nav.perShare!, 2);
    for (const r of [results, at]) same(r.valuation.comps.priceToNav!.mid, expected);
    const workbook = buildReitWorkbook(reitInput(m));
    const nav = findSheet(workbook, REIT_SHEET.nav);
    setValue(nav, `B${NAV_ROW.capRate}`, 0.075, { role: "input" });
    evaluateWorkbook(workbook);
    same(navValue(workbook, NAV_ROW.navPerShare) as number, at.valuation.nav.perShare!);
    same(navValue(workbook, NAV_ROW.peerValue) as number, expected);
  });

  it.each(["December 8", "current"])("%s: keeps WELL’s healthcare and mixed-type cases as sensitivities only", (period) => {
    const saved = members.get("WELL")!;
    const m = period === "current" ? saved : decemberMember(saved);
    const r = m.results as ReitResults;
    expect(r.capRateStart.basis).toBe("convention");
    expect(r.settings.capRate).toBe(0.0625);
    const nav = findSheet(buildReitWorkbook(reitInput(m)), REIT_SHEET.nav);
    const scenarios = r.capRateStart.scenarios!;
    expect(scenarios).toHaveLength(3);
    scenarios.forEach((s, i) => {
      const expected = r.valuation.nav.perShare! + (5879.004 - 268.676) * (1 / s.capRate - 1 / 0.0625) / 745.0935;
      expect(s.perShare).toBeCloseTo(expected, 4);
      same(shown(nav.cells.get(`C${NAV_ROW.sensitivityFirst + i}`)) as number, s.perShare!);
    });
    if (period === "December 8") {
      expect(scenarios[1]!.perShare).toBeCloseTo(113.03, 2);
      expect(scenarios[2]!.perShare).toBeCloseTo(98.30, 2);
    } else {
      // Sep 30, 2026 claims (USD millions), including development at cost and
      // noncontrolling interests excluding the units in the denominator.
      const net = 1239.412 + 2274.91 + 6807.67 - 18154.098 - 5693.221 - 521.5394700230681;
      const p = publishedPeers(peers);
      const rates = [p.VTR, p.DOC, p.O, p.VICI].map(x => x.figures.impliedCapRate);
      [rates[0], median(rates.slice(0, 2)), median(rates)].forEach((rate, i) => {
        same(scenarios[i]!.capRate, rate);
        same(scenarios[i]!.perShare!, ((5879.004 - 268.676) / rate + net) / 745.093474860477);
      });
    }
  });

  it.each(REITS)("%s: names and orders its sheets as the operating workbook does, and sources its inputs", (ticker) => {
    const m = members.get(ticker)!;
    const workbook = buildReitWorkbook(reitInput(m));
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Cover", "Net asset value", "Cap rate", "Comps", "Precedents", "REIT lines", "Financials", "Notes"]);
    const nav = findSheet(workbook, REIT_SHEET.nav);
    expect(nav.cells.get(`H${NAV_ROW.capRate}`)?.value).toBe(m.data.defaults.fieldNotes!.capRate);
    const notes = [...findSheet(workbook, REIT_SHEET.notes).cells.values()].map((cell) => String(cell.value ?? "")).join("\n");
    expect(notes).toContain(`CIK ${m.snapshot.financials.identity.cik}`);
    expect(notes).toContain("Risk-free rate");
  });

  it("moves an EV/EBITDA headline when a peer's multiple is typed over, as the engine would", () => {
    const m = members.get("EQIX")!;
    const results = m.results as ReitResults;
    expect(results.settings.lead).toBe("evToEbitda");
    const workbook = buildReitWorkbook(reitInput(m));
    const comps = findSheet(workbook, REIT_SHEET.comps);
    const first = results.evToEbitdaPeers.peers[0]!;
    const cell = [...comps.cells.entries()].find(([address, c]) => address.startsWith("B") && c.value === first.figures.evToEbitda)!;
    setValue(comps, cell[0], first.figures.evToEbitda! * 1.5, { role: "model" });
    evaluateWorkbook(workbook);
    const values = results.evToEbitdaPeers.peers.map((peer) => (peer === first ? peer.figures.evToEbitda! * 1.5 : peer.figures.evToEbitda));
    const v = results.valuation;
    const expected = enterpriseRange(values, results.figures.ebitda, v.claimsAhead, v.claims!.sharesAndUnits)!.mid;
    same(navValue(workbook, NAV_ROW.headlineCheck + HEADLINE_CHECK_OFFSET.live) as number, expected);
  });
});
