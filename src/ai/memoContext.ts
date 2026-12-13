// Contextual agreement is required in addition to matching signed amounts.
// Read the nearest financial phrase, preserving compounds such as "EV /
// EBITDA" which are different measures from EBITDA or enterprise value.
const metrics = [
  /wacc|(?:weighted[- ]average[- ])?cost[- ]of[- ]capital|discount rate/,
  /cost[- ]of[- ]equity/,
  /cost[- ]of[- ]debt/,
  /p\s*\/\s*ffo|price[- ]to[- ](?:ffo|funds from operations)/,
  /gross (?:profit )?margin/,
  /ebitda margins?/,
  /(?:ebit|operating(?: income)?) margin/,
  /net (?:income |profit )?margin/,
  /(?:sales|revenue) (?:growth|cagr)/,
  /terminal growth(?: rate)?|perpetuity growth(?: rate)?/,
  /terminal value/,
  /ev\s*\/\s*ebitda|ebitda-based peer (?:estimate|value|valuation)/,
  /ev\s*\/\s*(?:revenue|sales)|(?:revenue|sales)-based peer (?:estimate|value|valuation)/,
  /p\s*\/\s*e|price[- ]to[- ]earnings/,
  /enterprise value|ev/,
  /equity value|market cap(?:italization)?/,
  /ebitda/,
  /revenue|revenues|sales/,
  /net income|net profit/,
  /net debt/,
  /gross debt|total debt/,
  /free cash flow|ufcf|fcf/,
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
  const clause = text
    .slice(Math.max(0, start - 110), start)
    .split(boundary)
    .at(-1)!;
  // Keep a metric set off by a comma ("Cost of capital, at 10%")
  // without borrowing a previous amount or an unrelated clause.
  const prefix = text.slice(Math.max(0, start - clause.length - 80), start - clause.length);
  const adjacentPhrase = /,\s*$/.test(prefix) && /^\s*(?:at|of|is|was|now|currently)?\s*$/i.test(clause)
    ? prefix.replace(/,\s*$/, "").split(boundary).at(-1) ?? ""
    : "";
  const commaMetric = adjacentPhrase.match(phrases)?.at(-1);
  const before = (commaMetric && adjacentPhrase.trimEnd().endsWith(commaMetric) && clause.trim() ? adjacentPhrase : "") + " " + clause;
  const after = text.slice(end, end + 110).split(boundary)[0]!;
  const preceding = before.match(phrases)?.at(-1);
  const candidate = after.match(phrases)?.[0];
  // A comparison ("below the cost of equity") or a later reference to
  // the multiple computed from an amount does not name that amount.
  const following = candidate && /cost[- ]of[- ](?:equity|debt|capital)|price[- ]to[- ]ffo/i.test(candidate)
    && /\b(?:above|below|greater than|less than|basis for)\b/i.test(after.slice(0, after.indexOf(candidate))) ? undefined : candidate;
  // "The $A P/E estimate exceeds the $B EV/EBITDA estimate" gives each
  // figure its own adjacent metric. Do not inherit P/E from the other price.
  const postModifier = /^\s*(?:(?:base|upside|downside|median|peer|forecast|projected|annual|price-implied|implied|case|(?:first|opening|final)[ -]year)\s+)*/i.exec(after)![0];
  const adjacent = following && after.slice(postModifier.length).toLowerCase().startsWith(following.toLowerCase());
  const name = adjacent && !/\b(?:is|was|at|of|gives|yields)\s*$/i.test(before) ? following : preceding ?? following;
  const metric = name && metrics.find((p) => p.test(name));
  const local = before + " " + after;
  // In "In FY2024, WACC was ..." the leading period is set off by a
  // comma. Retain that one qualifier without importing an adjacent amount.
  const qualifier = /\b(?:fy\s*|fiscal (?:year )?|q[1-4]\s*)(?:19|20)\d\d,\s*$/i.exec(prefix)?.[0] ?? "";
  // In "from X in the opening year to Y in the final year" the qualifier
  // after each amount belongs to that amount, even across a range.
  const forecastYear = /^\s*(?:million |billion )?(?:(?:in|for) the )?(first|opening|final)[ -]year\b/i.exec(after)?.[1] ??
    /\b(first|opening|final)[ -]year\b(?!\s+to\s*$)/i.exec(before)?.[1];
  const growth = name && /(?:sales|revenue) (?:growth|cagr)/i.test(name);
  const growthPhrase = adjacent && name === following ? after : before;
  const implied = growth && /reverse dcf|implied|(?:price|quote) (?:requires|implies)/i.test(growthPhrase);
  const forecast = growth && !implied && /\bforecast\b/i.test(growthPhrase);
  // In “the $A peer estimate exceeds the $B close” the adjacent noun
  // identifies the quote independently of the metric describing $A.
  const close = /^\s+(?:closing price|share price|quote|close|market price)\b/i.test(after);
  const specialistValue = /^\s+model value\b/i.test(after);
  const namedPeriods = periods(qualifier + " " + local);
  const casePrefix = /\b(?:base|upside|downside|bull|bear) case,\s*$/i.exec(prefix)?.[0] ?? "";
  const namedCase = scenario.exec(local + " " + casePrefix)?.[0]?.toLowerCase();

  return (label: string) => {
    if (namedPeriods.length && !namedPeriods.every((p) => periods(label).includes(p))) return false;
    if (close) return /^share price\b/i.test(label);
    if (specialistValue && /^value per share$/i.test(label) && !namedCase && !forecastYear) return true;
    if (implied && !/impli(?:ed|es)|reverse dcf/i.test(label)) return false;
    if (forecast && !/projected|forecast/i.test(label)) return false;
    if (forecastYear && !label.toLowerCase().includes(forecastYear.toLowerCase() === "final" ? "final year" : "first year")) return false;
    if (metric && !label.match(phrases)?.some((phrase) => metrics.find((p) => p.test(phrase)) === metric)) return false;
    if (namedCase && !label.toLowerCase().includes(namedCase)) return false;
    return true;
  };
}
