// =============================================================================
// SUM OF THE PARTS: THE ARITHMETIC
// Each part's gross value from its metric and method, less the claims it
// carries; the included parts' sum; and the bridge from that sum to equity per
// share. The parts add to the bridge's first line exactly (plan section 8). Pure.
// =============================================================================

import type { BridgeResult, PartInput, PartResult, PartsFigure, PartsInput, PartsResult, PartsStep } from "./types";

const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value);
const times = (value: number): string => `${value.toFixed(2)}x`;
const pct = (value: number): string => `${(value * 100).toFixed(1)}%`;

const term = <S>(label: string, figure: PartsFigure<S>) => ({ label, value: figure.value, source: figure.source });

/** Each method in words, for the parts table's method column. */
export const METHOD_FORMULA = {
  multiple: "metric × multiple",
  bookMultiple: "book × multiple of book",
  insurer: "book × the life insurers' price to book",
  marketValue: "market value − tax on the unrealized gain",
  faceValue: "face × (1 − haircut)",
} as const;

/** One part's value, with its steps. Does not know the total, so its share is left null. */
export function valuePart<S>(part: PartInput<S>): PartResult<S> {
  const included = part.included !== false;
  const metric = part.metric.figure && finite(part.metric.figure.value) ? part.metric.figure : null;
  const claims = (part.claims ?? []).filter((claim) => finite(claim.figure.value)).map((claim) => term(claim.label, claim.figure));
  const claimsTotal = claims.reduce((sum, claim) => sum + claim.value, 0);
  const steps: PartsStep<S>[] = [];
  const base = {
    id: part.id,
    label: part.label,
    method: part.method,
    included,
    metricLabel: part.metric.label,
    metric,
    multiple: part.multiple ?? null,
    multipleLabel: part.multipleLabel ?? null,
    haircut: part.haircut ?? null,
    taxRate: part.tax?.rate ?? null,
    claims,
    claimsTotal,
    shareOfTotal: null,
    perShare: null,
  };
  const none = (missing: string): PartResult<S> => ({ ...base, tax: null, gross: null, value: null, steps, missing });
  if (!metric) return none(`${part.metric.label} is not filed.`);

  let gross: number;
  let tax: number | null = null;
  switch (part.method) {
    case "multiple":
    case "bookMultiple":
    case "insurer": {
      const multiple = part.multiple;
      if (!multiple || !finite(multiple.value)) return none(`No ${part.multipleLabel ?? "multiple"} is set for ${part.label}.`);
      gross = metric.value * multiple.value;
      steps.push({
        label: `${part.label}: gross value`,
        value: gross,
        formula: `${part.metric.label} × ${part.multipleLabel ?? "multiple"} ${times(multiple.value)} (${multiple.basis})`,
        inputs: [term(part.metric.label, metric)],
      });
      break;
    }
    case "marketValue": {
      const cost = part.tax?.cost && finite(part.tax.cost.value) ? part.tax.cost : null;
      const rate = part.tax?.rate && finite(part.tax.rate.value) ? part.tax.rate : null;
      tax = cost && rate ? Math.max(metric.value - cost.value, 0) * rate.value : 0;
      const haircut = part.haircut && finite(part.haircut.value) ? part.haircut.value : 0;
      gross = (metric.value - tax) * (1 - haircut);
      if (cost && rate) {
        steps.push({
          label: `${part.label}: tax on the unrealized gain`,
          value: tax,
          formula: `max(market value − cost, 0) × ${pct(rate.value)} (${rate.basis})`,
          inputs: [term(part.metric.label, metric), term("Cost", cost)],
        });
      }
      steps.push({
        label: `${part.label}: gross value`,
        value: gross,
        formula: cost && rate ? `${part.metric.label} − tax on the unrealized gain${haircut ? `, × (1 − ${pct(haircut)})` : ""}` : `${part.metric.label} at market${haircut ? `, × (1 − ${pct(haircut)})` : ""}`,
        inputs: [term(part.metric.label, metric)],
      });
      break;
    }
    case "faceValue": {
      const haircut = part.haircut && finite(part.haircut.value) ? part.haircut : null;
      gross = metric.value * (1 - (haircut?.value ?? 0));
      steps.push({
        label: `${part.label}: gross value`,
        value: gross,
        formula: haircut ? `${part.metric.label} × (1 − ${pct(haircut.value)}) (${haircut.basis})` : `${part.metric.label} at face`,
        inputs: [term(part.metric.label, metric)],
      });
      break;
    }
  }
  const value = gross - claimsTotal;
  if (claims.length) {
    steps.push({
      label: `${part.label}: value`,
      value,
      formula: `Gross value − ${claims.map((claim) => claim.label).join(" − ")}`,
      inputs: claims,
    });
  }
  return { ...base, tax, gross, value, steps, missing: null };
}

/** Each part's value, the included parts' sum, and the bridge to equity per share. */
export function valueParts<S>(input: PartsInput<S>): PartsResult<S> {
  const valued = input.parts.map((part) => valuePart(part));
  const counted = valued.filter((part) => part.included && part.value !== null);
  const sumOfParts = counted.reduce((sum, part) => sum + part.value!, 0);
  const bridge = bridgeToEquity(input, sumOfParts, counted);
  const parts = valued.map((part) => ({
    ...part,
    shareOfTotal: part.included && part.value !== null && sumOfParts > 0 ? part.value / sumOfParts : null,
    perShare: part.value !== null && bridge.shares ? part.value / bridge.shares : null,
  }));
  const unvalued = parts.filter((part) => part.included && part.value === null).map((part) => part.label);
  return { parts, bridge, complete: unvalued.length === 0, unvalued };
}

function bridgeToEquity<S>(input: PartsInput<S>, sumOfParts: number, counted: PartResult<S>[]): BridgeResult<S> {
  const { bridge } = input;
  const amountOf = (figure: PartsFigure<S> | null): number => (figure && finite(figure.value) ? figure.value : 0);
  const inputsOf = (label: string, figure: PartsFigure<S> | null) => (figure && finite(figure.value) ? [term(label, figure)] : []);
  const corporateDebt = amountOf(bridge.corporateDebt);
  const preferred = amountOf(bridge.preferred);
  const noncontrollingInterests = amountOf(bridge.noncontrollingInterests);
  const corporateCash = amountOf(bridge.corporateCash);
  const equityValue = sumOfParts - corporateDebt - preferred - noncontrollingInterests + corporateCash;
  const shareTerms = bridge.shares.filter((s) => finite(s.figure.value)).map((s) => term(s.label, s.figure));
  const totalShares = shareTerms.reduce((sum, s) => sum + s.value, 0);
  const shares = shareTerms.length && totalShares > 0 ? totalShares : null;
  const perShare = shares ? equityValue / shares : null;

  const steps: PartsStep<S>[] = [
    {
      label: "Sum of the parts",
      value: sumOfParts,
      formula: counted.length ? counted.map((part) => part.label).join(" + ") : "No part has a value",
      inputs: [],
    },
    { label: "Less corporate debt", value: -corporateDebt, formula: "Debt the parts do not carry themselves", inputs: inputsOf("Corporate debt", bridge.corporateDebt) },
    { label: "Less preferred", value: -preferred, formula: "Preferred stock at its carrying amount", inputs: inputsOf("Preferred", bridge.preferred) },
    { label: "Less noncontrolling interests", value: -noncontrollingInterests, formula: "Owners' claims inside the parts that are not the company's", inputs: inputsOf("Noncontrolling interests", bridge.noncontrollingInterests) },
    { label: "Plus corporate cash", value: corporateCash, formula: "Cash the parts do not count themselves", inputs: inputsOf("Corporate cash", bridge.corporateCash) },
    { label: "Equity value", value: equityValue, formula: "Sum of the parts − corporate debt − preferred − noncontrolling interests + corporate cash", inputs: [] },
  ];
  if (shares) {
    steps.push({ label: "Shares", value: shares, formula: shareTerms.map((s) => s.label).join(" + "), inputs: shareTerms });
    steps.push({ label: "Value per share", value: perShare!, formula: "Equity value ÷ shares", inputs: [] });
  }
  return { sumOfParts, corporateDebt, preferred, noncontrollingInterests, corporateCash, equityValue, shares, perShare, steps };
}
