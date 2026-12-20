import { holdSummary, isCarriedNote, isHoldNote, rowHold, type FilingRegister } from "@/data/universe/filingHolds";
import type { ScreenRow } from "./catalog";

/**
 * Keep the original saved check in the evidence, including its percentages and rule names. `register`: the one the
 * row was published with, when not the saved release's.
 */
export function reviewSummary(row: ScreenRow, register?: FilingRegister): string {
  if (row.state !== "review") return "";
  // A carried issuer (scripts/refresh/carried.ts): its flag, the date its values are from and what it waits on.
  if (isCarriedNote(row.note)) {
    const hold = rowHold(row, register);
    return hold ? holdSummary(hold, register?.asOf) : row.note!.slice(0, row.note!.indexOf(":") + 1);
  }
  if (isHoldNote(row.note)) {
    // A filing hold or a contained issuer (plan P4): the last published value and what it waits on, in one line. The full
    // note keeps the citations.
    const hold = rowHold(row, register);
    return hold ? holdSummary(hold) : row.note!.slice(0, row.note!.indexOf(".", "Valuation withheld. ".length) + 1);
  }
  const reason = row.valuation?.review ?? row.note ?? "";
  if (row.note?.startsWith("Valuation withheld")) {
    if (/mixes the two bases|restates last year/.test(reason))
      return "Valuation withheld. The latest filing excludes a business still included in the annual results.";
    return "Valuation withheld. Check the reporting basis in the filings.";
  }
  const spending = /capex taking (\d+(?:\.\d+)?%)/i.exec(reason)?.[1];
  if (spending && /recurring charge/i.test(reason))
    return `Review spending and recurring costs. Capital spending takes ${spending} of forecast EBITDA.`;
  if (/terminal value is/.test(reason)) return "Review how much value depends on cash flows after the forecast period.";
  if (/capex is above|capex taking/i.test(reason))
    return "Review how much cash the company needs for capital spending.";
  if (/working capital releases/.test(reason)) return "Review the cash released from working capital in the forecast.";
  if (/negative in every projected year/.test(reason))
    return "Review negative free cash flow throughout the forecast.";
  if (/Knife-edge/.test(reason)) return "Review the adjustments. A small change in treatment moves the valuation.";
  if (/growth beyond/.test(reason))
    return "Review growth assumptions. The price implies stronger growth than the model.";
  if (/price expects a decline/.test(reason)) return "Review growth assumptions. The price implies a decline.";
  if (/discount rate|beta of/.test(reason)) return "Review the rate used to discount future cash flows.";
  if (/net debt/.test(reason)) return "Review how much value goes to creditors and other claims.";
  if (/margin|year-5 EBITDA/.test(reason)) return "Review how projected profits compare with recent results.";
  if (/Material segments are excluded/.test(reason))
    return "Material businesses are excluded. The subtotal cannot be compared with the full share price.";
  if (/days only|acquisition closed/.test(reason))
    return "Review the reporting period. It includes only part of the merged business’s first year.";
  if (/cap rate/.test(reason))
    return "Review the property income and capitalization rate used to estimate asset value.";
  if (/underwriting|default ROE/.test(reason))
    return "Review the expected return on equity and underwriting assumptions.";
  if (/tangible book/.test(reason)) return "Review the valuation relative to tangible book value.";
  if (/peer|comparables/.test(reason)) return "Review the peer multiples and how closely the companies match.";
  if (/EBITDA/.test(reason)) return "Review the earnings multiple, debt and share count.";
  return "Review the starting assumptions in the company model.";
}
