import { Notice } from "@/components/ui/Notice";
import { longDate, multiple, percent, plain } from "@/workspace/format";
import { isRecord, type PreviousCase } from "@/workspace/session";

const savedDate = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

// Only display named assumptions. Never render a serialized session, private
// announcement, deal source, or memo, and never run an old case in today's model.
function assumptions(value: unknown) {
  const rows = new Map<string, string>();
  if (!isRecord(value)) return rows;
  const figure = (label: string, input: unknown, format = percent) => {
    if (typeof input === "number" && Number.isFinite(input)) rows.set(label, format(input));
  };
  const tickers = (label: string, input: unknown) => {
    if (Array.isArray(input) && input.every(t => typeof t === "string" && /^[A-Z][A-Z0-9.-]{0,9}$/.test(t))) {
      rows.set(label, input.join(", ") || "None");
    }
  };
  const { dcf, shared, deal, parts, peerEdits, feeLbo } = value;
  if (isRecord(dcf)) {
    for (const [label, date] of [["Period end", dcf.periodEnd], ["Valuation date", dcf.valuationDate]] as const) {
      if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))) rows.set(label, longDate(date));
    }
    if (typeof value.activeCase === "string" && ["base", "upside", "downside"].includes(value.activeCase)) rows.set("Case", value.activeCase);
    figure("WACC override", dcf.waccOverride);
    figure("Risk-free rate", dcf.riskFreeRate);
    figure("Equity risk premium", dcf.equityRiskPremium);
    figure("Beta", dcf.beta, n => plain(n, 2));
    figure("Debt weight", dcf.debtWeight);
    figure("Terminal growth", dcf.terminalGrowthRate);
    figure("DCF exit multiple", dcf.exitMultiple, multiple);
  }
  if (isRecord(shared)) {
    figure("Shared · Tax rate", shared.taxRate);
    if (Array.isArray(shared.revenueGrowth)) shared.revenueGrowth.forEach((rate, i) => figure(`Shared · Revenue growth · year ${i + 1}`, rate));
  }
  if (isRecord(value.overrides)) {
    const fields = { revenueGrowth: "Revenue growth", cogsPercent: "Cost of sales", sgaPercent: "SG&A",
      rndPercent: "R&D", otherOpexPercent: "Other operating costs", sbcPercent: "Stock compensation",
      daPercent: "D&A", capexPercent: "Capex", nwcPercent: "Working capital" };
    for (const model of ["dcf", "lbo"]) {
      const overrides = value.overrides[model];
      if (!isRecord(overrides)) continue;
      const prefix = model.toUpperCase() + " override · ";
      figure(prefix + "Tax rate", overrides.taxRate);
      figure(prefix + "Years", overrides.projectionYears, plain);
      for (const [field, label] of Object.entries(fields)) {
        const rates = overrides[field];
        if (Array.isArray(rates)) rates.slice(0, 10).forEach((rate, i) => figure(prefix + label + " · year " + (i + 1), rate));
      }
    }
  }
  if (isRecord(deal)) {
    figure("Buyout premium", deal.premiumPct);
    figure("Buyout entry multiple", deal.entryMultiple, multiple);
    figure("Buyout exit multiple", deal.exitMultiple, multiple);
    figure("Exit year", deal.exitYear, plain);
  }
  tickers("Peers", value.peers);
  if (Array.isArray(value.deals)) rows.set("Transactions", String(value.deals.length));
  if (isRecord(peerEdits)) {
    tickers("Added peers", peerEdits.added);
    tickers("Removed peers", peerEdits.removed);
  }
  figure("Cost of equity", value.costOfEquity);
  figure("Starting return", value.startingReturn);
  figure("Terminal return", value.terminalReturn);
  figure("Growth", value.growth);
  figure("Terminal growth", value.terminalGrowth);
  figure("Capital target", value.capitalTarget, value.capitalBasis === "premiumsToEquity" ? multiple : percent);
  figure("Cap rate", value.capRate);
  figure("NOI growth", value.noiGrowth);
  figure("Dividend growth", value.dividendGrowth);
  if (Array.isArray(parts)) {
    for (const part of parts) {
      if (!isRecord(part) || typeof part.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(part.id)) continue;
      const name = part.id.replace(/([a-z])([A-Z])/g, "$1 $2");
      figure(`${name} · multiple`, part.multiple, multiple);
      figure(`${name} · haircut`, part.haircut);
      figure(`${name} · tax rate`, part.taxRate);
      if (typeof part.included === "boolean") rows.set(`${name} · included`, part.included ? "Yes" : "No");
    }
  }
  if (isRecord(feeLbo)) {
    figure("Fee growth", feeLbo.growth);
    figure("Target IRR", feeLbo.targetIrr);
    figure("Leverage", feeLbo.leverage, multiple);
  }
  return rows;
}

export function CaseComparison({ previous, current }: { previous: PreviousCase[]; current: unknown }) {
  if (!previous.length) return null;
  const now = assumptions(current);
  return (
    <div className="mb-4 max-w-[68ch]">
      <Notice>
        Earlier work uses different data or model settings. It stays separate in this browser.
        {previous.map(({ savedAt, inputs }, index) => {
          const saved = assumptions(inputs);
          const labels = [...new Set([...saved.keys(), ...now.keys()])];
          const date = savedAt && Number.isFinite(Date.parse(savedAt)) ? savedDate.format(new Date(savedAt)) : null;
          return (
            <details key={index} className="mt-1">
              <summary className="cursor-pointer py-2 font-semibold">Compare saved inputs{date ? ` · ${date}` : ` · case ${index + 1}`}</summary>
              <table className="w-full table-fixed text-right tabular-nums">
                <caption className="sr-only">Selected model inputs from this browser and the current workspace</caption>
                <thead><tr className="border-b border-rule-strong">
                  <th scope="col" className="w-2/5 text-left">Input</th>
                  <th scope="col">Saved</th>
                  <th scope="col">Current</th>
                </tr></thead>
                <tbody>
                  {labels.map(label => (
                    <tr key={label} className="border-b border-rule align-top">
                      <th scope="row" className="py-1 text-left font-normal">{label}</th>
                      <td className="py-1 pl-1">{saved.get(label) ?? "—"}</td>
                      <td className="py-1 pl-1">{now.get(label) ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-1 text-ink-2">Selected assumptions only. A dash means no value was set or available.</p>
            </details>
          );
        })}
      </Notice>
    </div>
  );
}
