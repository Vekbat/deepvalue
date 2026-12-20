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

/** The words before a figure that describe it, and the text before those. */
function leadingWords(text: string, start: number) {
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
  return { before, prefix };
}

export function claimMatches(text: string, start: number, end: number) {
  const { before, prefix } = leadingWords(text, start);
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

// --- The second reading ----------------------------------------------------------------------------------------
// claimMatches above is the first reading, and it decides every figure it can attribute. A figure it attributes to no
// fact is read once more, by claimMatchesAgain, with these tolerances (docs/memos.md, "How figures are matched"):
//  1. Words after a comparison ("above", "below", "exceeds", "against", "versus", "than") describe the other
//     figure, not this one: in "the $222.15 share price is below the DCF base case of $319.18", DCF and base case
//     are not the quote's.
//  2. A case ("base case") named near a figure must be the fact's case only when the fact names a case: the share
//     price, the WACC and a peer median have none.
//  3. A measure, period or qualifier named near a figure may be named by the fact's label or by the fact's own words
//     around that figure ("market value is 82x EBITDA", "41.3% LTM"). The measure must be the fact's, as in the first
//     reading, with two readings of the same measure: revenue said to grow or compound ("compounds revenue at
//     5.1%") is revenue growth, and a multiple of EBITDA or revenue ("35x EBITDA") is EV / EBITDA or EV / revenue.
//     A figure said to grow or compound must be a growth in the fact as well: "EBITDA 17.6% of revenue" is no growth.
//  4. A case set off by a comma names the figure after it only when it opens the sentence ("In the base case, revenue
//     grows 3.9%"), not when it ends the clause of the figure before ("(6.6%) in the base case, (12.1%) in the downside").
// The amount itself must still be the fact's, with the same sign, currency, scale and unit.

const COMPARISON = /\b(?:above|below|beneath|exceeds?|exceeding|exceeded|higher than|lower than|greater than|less than|more than|ahead of|short of|against|versus|vs\.|compared (?:with|to)|relative to|trails?)\b/gi;

/** The words before a figure from the last comparison word on: those before it describe the figure it compares with. */
const sinceComparison = (before: string) => {
  let from = 0;
  for (const match of before.matchAll(COMPARISON)) from = match.index + match[0].length;
  return before.slice(from);
};
/** The words after a figure up to the first comparison word. */
const untilComparison = (after: string) => {
  const match = new RegExp(COMPARISON.source, "i").exec(after);
  return match ? after.slice(0, match.index) : after;
};

/** In a fact's own text, only a contrast joins two measures: "above" there is a threshold ("deals above 35x"). */
const CONTRAST = /\b(?:against|versus|vs\.|compared (?:with|to)|relative to|whereas)\b/gi;

/**
 * The words that describe a figure inside a fact's own text ("market value is 82x EBITDA against the DCF's 9.7x"
 * gives 82x "market value is … EBITDA" and 9.7x "the DCF's"): its clause on each side, up to a contrast.
 */
export function wordsAround(text: string, start: number, end: number): string {
  const clauseBefore = text.slice(Math.max(0, start - 110), start).split(boundary).at(-1)!;
  let from = 0;
  for (const match of clauseBefore.matchAll(CONTRAST)) from = match.index + match[0].length;
  const clauseAfter = text.slice(end, end + 110).split(boundary)[0]!;
  const to = new RegExp(CONTRAST.source, "i").exec(clauseAfter)?.index ?? clauseAfter.length;
  return `${clauseBefore.slice(from)} ${clauseAfter.slice(0, to)}`.trim();
}

/** The measure a phrase names, as the readings find it. */
const measureOf = (phrase: string) => metrics.find((p) => p.test(phrase));
const REVENUE = measureOf("revenue");
const REVENUE_GROWTH = measureOf("revenue growth");
const EBITDA = measureOf("EBITDA");
const EV_EBITDA = measureOf("EV / EBITDA");
const EV_REVENUE = measureOf("EV / revenue");
const GROWS = /\b(?:grow(?:s|th|ing|n)?|grew|compound(?:s|ed|ing)?|cagr)\b/i;

/**
 * The second reading of a figure's claim (the tolerances above). Returns a test of one fact: its label, and its own
 * words around the amount (empty for a fact that is the amount alone).
 */
export function claimMatchesAgain(text: string, start: number, end: number) {
  const leading = leadingWords(text, start);
  const before = sinceComparison(leading.before);
  const after = untilComparison(text.slice(end, end + 110).split(boundary)[0]!);
  const prefix = leading.prefix;
  const preceding = before.match(phrases)?.at(-1);
  const candidate = after.match(phrases)?.[0];
  const postModifier = /^\s*(?:(?:base|upside|downside|median|peer|forecast|projected|annual|price-implied|implied|case|(?:first|opening|final)[ -]year)\s+)*/i.exec(after)![0];
  const adjacent = candidate && after.slice(postModifier.length).toLowerCase().startsWith(candidate.toLowerCase());
  const name = adjacent && !/\b(?:is|was|at|of|gives|yields)\s*$/i.test(before) ? candidate : preceding ?? candidate;
  const local = before + " " + after;
  const read = name ? measureOf(name) : undefined;
  const grows = GROWS.test(local);
  const metric = read === REVENUE && grows ? REVENUE_GROWTH : read;
  const multiple = /x$/i.test(text.slice(start, end));
  const sameMeasure = (m: RegExp | undefined) => m === metric
    || (multiple && ((metric === EBITDA && m === EV_EBITDA) || (metric === REVENUE && m === EV_REVENUE)));
  const qualifier = /\b(?:fy\s*|fiscal (?:year )?|q[1-4]\s*)(?:19|20)\d\d,\s*$/i.exec(prefix)?.[0] ?? "";
  const forecastYear = /^\s*(?:million |billion )?(?:(?:in|for) the )?(first|opening|final)[ -]year\b/i.exec(after)?.[1] ??
    /\b(first|opening|final)[ -]year\b(?!\s+to\s*$)/i.exec(before)?.[1];
  const growth = metric === REVENUE_GROWTH;
  const growthPhrase = adjacent && name === candidate ? after : before;
  const implied = growth && /reverse dcf|implied|(?:price|quote) (?:requires|implies)/i.test(growthPhrase);
  const forecast = growth && !implied && /\bforecast\b/i.test(growthPhrase);
  const close = /^\s+(?:closing price|share price|quote|close|market price)\b/i.test(after);
  const specialistValue = /^\s+model value\b/i.test(after);
  const namedPeriods = periods(qualifier + " " + local);
  const casePrefix = /(?:^|[.;:!?]\s+)(?:(?:in|under|for) )?(?:the )?(?:base|upside|downside|bull|bear) case,\s*$/i.exec(prefix)?.[0] ?? "";
  const namedCase = scenario.exec(local + " " + casePrefix)?.[0]?.toLowerCase();

  return (label: string, words = "") => {
    const named = `${label} ${words}`;
    if (namedPeriods.length && !namedPeriods.every((p) => periods(named).includes(p))) return false;
    if (close) return /^share price\b/i.test(label);
    if (specialistValue && /^value per share$/i.test(label) && !namedCase && !forecastYear) return true;
    if (implied && !/impli(?:ed|es)|reverse dcf/i.test(named)) return false;
    if (forecast && !/projected|forecast/i.test(named)) return false;
    if (forecastYear && !named.toLowerCase().includes(forecastYear.toLowerCase() === "final" ? "final year" : "first year")) return false;
    if (metric && !named.match(phrases)?.some((phrase) => sameMeasure(measureOf(phrase)))) return false;
    if (grows && !GROWS.test(named)) return false;
    if (namedCase && scenario.test(named) && !named.toLowerCase().includes(namedCase)) return false;
    return true;
  };
}
