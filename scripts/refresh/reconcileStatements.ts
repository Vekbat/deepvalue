import type { CompanyFinancials, SourcedValue } from "@/data/model";
import type { Snapshot } from "@/terminal/data";
import { balanceNote, cashBridge } from "@/terminal/cashBridge";
import { universeEntry } from "@/data/universe";
import { dataGates } from "../universe/gates";
import { kindDataGates } from "../universe/kindGates";
import { digest } from "./manifest";
import { known } from "./reconcileLimits";

export type Row = Snapshot["rows"][number];
type Finding = {
  ticker: string;
  gate: string;
  period: string;
  reason: string;
  expected?: number | null;
  actual?: number | null;
  evidence?: string;
  fields?: string[];
  accessions?: string[];
};
type Limitation = Finding & { owner: string; recheck: string };

// Compare dollars within one dollar, including DCF figures after converting
// millions back to dollars. Per-share checks use 1e-7 USD and rates 1e-10.
// These accommodate floating point order of operations, never source gaps.
export class Audit {
  issues: Finding[] = [];
  limitations: Limitation[] = [];
  unavailable: { field: string; reason: string }[] = [];
  peerRiskPool?: string[];
  calculations: Record<string, number | null> = {};
  constructor(readonly ticker: string, readonly period: string) {}

  fail(gate: string, reason: string) {
    this.issues.push({ ticker: this.ticker, gate, period: this.period, reason });
  }
  compare(gate: string, actual: number | null | undefined, expected: number | null, tolerance = 1e-7) {
    if (expected === null ? actual === null :
      Number.isFinite(expected) && actual != null && Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance) return;
    this.issues.push({ ticker: this.ticker, gate, period: this.period, reason: "Recalculation differs or input missing",
      actual: actual ?? null, expected });
  }
  unavailableFor(field: string, reason: string) {
    this.unavailable.push({ field, reason });
  }
  exception(gate: string, period: string, reason: string, fields: string[], accessions: string[],
    evidence: unknown, residual?: number | null) {
    const finding: Finding = { ticker: this.ticker, gate, period, reason, fields, accessions,
      ...(residual !== undefined ? { expected: 0, actual: residual } : {}) };
    finding.evidence = digest({ finding, evidence });
    const id = [this.ticker, gate, period].join("/");
    if (Object.hasOwn(known,id) && known[id] === finding.evidence) {
      this.limitations.push({ ...finding, owner: "Financial statements",
        recheck: "Recompute every run. Hold for review on new source, period, missing line or changed figure." });
    } else this.issues.push(finding);
  }
}

function evidenceFor(company: CompanyFinancials, lines: Record<string, SourcedValue | null | undefined>) {
  const accessions = new Set<string>();
  const values = Object.entries(lines).map(([name,line]) => {
    if (!line) return [name,null];
    if (line.source.kind !== "reported") return [name,line];
    const { filing, ...source } = line.source;
    const ref = company.filings[filing];
    accessions.add(ref.accession);
    return [name, line.value, source, ref];
  });
  return { fields:Object.keys(lines), accessions:[...accessions].sort(), values };
}

function trace(a: Audit, c: CompanyFinancials, node: unknown, path: string) {
  if (node === null || typeof node !== "object") return;
  if ("value" in node && typeof node.value === "number") {
    const { value, source:s } = node as SourcedValue;
    if (!Number.isFinite(value) || !s || !(s.kind === "reported" ?
      s.tag?.trim() && s.taxonomy?.trim() && s.end && /^\d{10}-\d{2}-\d{6}$/.test(c.filings[s.filing]?.accession) :
      s.kind === "derived" && s.formula?.trim().length > 5)) a.fail("traceable", path + " lacks a valid filing/tag or formula");
    return;
  }
  for (const [field,entry] of Object.entries(node)) trace(a,c,entry,path + "." + field);
}

export function statements(a: Audit, c: CompanyFinancials) {
  const { ticker } = c.identity;
  if (c.currency !== "USD" || c.report) a.fail("currency", "Expected saved USD filing data");
  trace(a,c,{annual:c.annual,quarterly:c.quarterly,ltm:c.ltm,sector:c.sector},"statements");
  const gates = !c.kind || c.kind === "operating" ? dataGates(c) : kindDataGates(c.kind,c);
  for (const [gate,result] of Object.entries(gates)) {
    if (result.pass) continue;
    const note = universeEntry(ticker)?.note;
    const fields = gate === "history" ? ["annual.incomeStatements.date","quarterly.incomeStatements.date","latestFiledPeriod"] :
      gate === "keyLines" ? ["annual.totalDebt","ltm.totalDebt"] : gate === "partsMetrics" ? ["annual.ownedInsurerBook","ltm.ownedInsurerBook"] : null;
    if (!fields || !note) { a.fail(gate,result.detail ?? "Failed data gate"); continue; }
    // The eight historical data gate limitations depend on filing availability.
    // Pin the entire saved statement set, excluding incidental collection time.
    const assumption = gate === "keyLines" ? " EV withheld. Model assumes no borrowings, unconfirmed by a reported debt total." : "";
    a.exception(gate, c.source.latestFiledPeriod ?? a.period, [result.detail,note].join(". ") + assumption, fields,
      c.filings.map(f => f.accession), { identity:c.identity, filings:c.filings, annual:c.annual, quarterly:c.quarterly,
        ltm:c.ltm, sector:c.sector ?? null, warnings:c.warnings });
  }
  const fy = c.annual.incomeStatements.at(-1)?.date;
  const end = c.ltm.incomeStatement?.date;
  for (const [name,b,period] of [["annual",c.annual.balanceSheets.at(-1),fy],["latest",c.ltm.balanceSheet,end]] as const) {
    if (!b || !period || b.date !== period) { a.fail(name + ".balance","Missing or misaligned balance sheet"); continue; }
    const {totalAssets, totalLiabilities, totalStockholdersEquity, minorityInterest, temporaryEquity} = b;
    // Sum only recorded claims. Absent optional claim lines are never used
    // as a plug. Any difference remains visible, including a rounding unit.
    const claims = [totalLiabilities,totalStockholdersEquity,minorityInterest,temporaryEquity]
      .reduce((s,line) => line ? s + line.value : s,0);
    const gap = totalAssets && totalLiabilities && totalStockholdersEquity ? totalAssets.value - claims : null;
    a.calculations[name + "BalanceResidualUSD"] = gap;
    if (gap === null || Math.abs(gap) > 1) {
      const evidence = evidenceFor(c,{totalAssets,totalLiabilities,totalStockholdersEquity,minorityInterest,temporaryEquity});
      const explanation = name === "latest" && balanceNote(c);
      a.exception(name + ".balance", period, explanation ? explanation.note : gap === null ?
        "Missing required balance sheet total. Cannot reconcile." : "Assets less all saved claims. Unreconciled at source precision.",
        evidence.fields,evidence.accessions,evidence.values,gap);
    }
  }
  const f = c.annual.cashFlowStatements.at(-1);
  if (!f || !fy || f.date !== fy) { a.fail("cash","Missing or misaligned cash flow statement"); return; }
  const { operatingCashFlow, investingCashFlow, financingCashFlow, netChangeInCash } = f;
  const bridge = cashBridge(c);
  const ref = bridge?.ref;
  const additions = [...(ref?.exchange != null ? [ref.exchange] : []), ...ref?.discontinued ?? []];
  const gap = operatingCashFlow && investingCashFlow && financingCashFlow && netChangeInCash ?
    netChangeInCash.value - operatingCashFlow.value - investingCashFlow.value - financingCashFlow.value -
      additions.reduce((s,n) => s + n * 1e6,0) : null;
  a.calculations.annualCashResidualUSD = gap;
  if (bridge) a.compare("cashBridge",bridge.residual * 1e6,gap,1);
  if (gap === null || Math.abs(gap) > 1 || !bridge) {
    const evidence = evidenceFor(c,{operatingCashFlow,investingCashFlow,financingCashFlow,netChangeInCash});
    const reason = gap !== null ? "Unexplained cash movement. Saved lines do not establish FX or discontinued flows." :
      c.warnings.some(w => w.code === "segment-predecessor") ? "Predecessor segment lacks a stand-alone cash flow statement." :
      "Missing annual cash movement line. Cannot reconcile.";
    a.exception("cash",fy,reason,evidence.fields,evidence.accessions,{ lines:evidence.values, ref:ref ?? null },gap);
  }
}
