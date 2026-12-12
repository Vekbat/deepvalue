// Contextual agreement is required in addition to matching signed amounts.
// Read the nearest financial phrase, preserving compounds such as "EV /
// EBITDA" which are different measures from EBITDA or enterprise value.
const metrics = [
  /wacc|weighted[- ]average cost of capital|discount rate/,
  /gross (?:profit )?margin/,
  /ebitda margin/,
  /(?:ebit|operating(?: income)?) margin/,
  /net (?:income |profit )?margin/,
  /(?:sales|revenue) growth/,
  /terminal growth(?: rate)?|perpetuity growth(?: rate)?/,
  /terminal value/,
  /ev\s*\/\s*ebitda/,
  /ev\s*\/\s*(?:revenue|sales)/,
  /p\s*\/\s*e|price[- ]to[- ]earnings/,
  /enterprise value|ev/,
  /equity value|market cap(?:italization)?/,
  /ebitda/,
  /revenue|revenues|sales/,
  /net income|net profit/,
  /net debt/,
  /gross debt|total debt/,
  /free cash flow|fcf/,
  /irr|internal rate of return/,
  /moic|multiple of money/,
  /premium/,
  /exit multiple/,
  /entry multiple/,
  /dcf|discounted cash flow/,
].map((pattern) => new RegExp("\\b(?:" + pattern.source + ")\\b", "i"));

const phrases = new RegExp(metrics.map((p) => p.source).join("|"), "gi");
const period = /\b(?:fy\s*|fiscal (?:year )?|q[1-4]\s*)(?:19|20)\d\d\b|\bltm\b|\blast twelve months\b/gi;
const scenario = /\b(?:base|upside|downside|bull|bear) case\b/i;

const periods = (text: string) =>
  (text.match(period) ?? []).map((p) =>
    p
      .toLowerCase()
      .replace(/fiscal (?:year )?/, "fy")
      .replace("last twelve months", "ltm")
      .replace(/\s/g, ""),
  );

// A clause boundary or another financial figure ends the local claim. The
// text is bounded because this runs on each figure as a memo is rendered.
const boundary = /[,;!?\n]|\.(?!\d)|\b(?:and|while|versus|but)\b|[$€£¥₹₩]|\d+(?:\.\d+)?(?:%|x\b)/i;

export function claimMatches(text: string, start: number, end: number) {
  const before = text
    .slice(Math.max(0, start - 110), start)
    .split(boundary)
    .at(-1)!;
  const after = text.slice(end, end + 110).split(boundary)[0]!;
  const preceding = before.match(phrases)?.at(-1);
  const following = after.match(phrases)?.[0];
  const name = preceding ?? following;
  const metric = name && metrics.find((p) => p.test(name));
  const local = before + " " + after;
  // In "In FY2024, WACC was ..." the leading period is set off by a
  // comma. Retain that one qualifier without importing an adjacent amount.
  const prefix = text.slice(Math.max(0, start - before.length - 40), start - before.length);
  const qualifier = /\b(?:fy\s*|fiscal (?:year )?|q[1-4]\s*)(?:19|20)\d\d,\s*$/i.exec(prefix)?.[0] ?? "";
  // In "from X in the opening year to Y in the final year" the qualifier
  // after each amount belongs to that amount, even across a range.
  const forecastYear = /^\s*(?:million |billion )?(?:in|for) the (first|opening|final) year\b/i.exec(after)?.[1] ??
    /\b(first|opening|final)[ -]year\b(?!\s+to\s*$)/i.exec(before)?.[1];
  const namedPeriods = periods(qualifier + " " + local);
  const namedCase = scenario.exec(local)?.[0]?.toLowerCase();

  return (label: string) => {
    if (forecastYear && !label.toLowerCase().includes(forecastYear.toLowerCase() === "final" ? "final year" : "first year")) return false;
    if (metric && !label.match(phrases)?.some((phrase) => metrics.find((p) => p.test(phrase)) === metric)) return false;
    if (namedCase && !label.toLowerCase().includes(namedCase)) return false;
    if (namedPeriods.length && !namedPeriods.every((p) => periods(label).includes(p))) return false;
    return true;
  };
}
