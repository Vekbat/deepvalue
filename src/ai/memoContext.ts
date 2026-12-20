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

// A comparison can end the description of a figure. It can only start a new
// description if another amount precedes it ("revenue fell below X" is one claim).
const comparison = /\b(?:rather than|above|below|beneath|exceeds?|exceeding|exceeded|higher than|lower than|greater than|less than|more than|ahead of|short of|against|versus|compared (?:with|to)|relative to|trails?)\b/i;
const forecast = /\b(?:forecast\w*|project(?:s|ed|ing|ions?)?|expect(?:s|ed|ing)?|estimates?)\b/i;
const peers = /\bpeers?\b/i;
const deals = /\b(?:precedent|deals?|transactions?)\b/i;

function localClaim(text: string, start: number, end: number) {
  const left = text.slice(Math.max(0, start - 150), start);
  const right = text.slice(end, end + 110);
  // Keep a metric separated from the amount by a dated period.
  const clause = left.replace(/,\s+(?=(?:LTM|FY\d{4})\b)/i, " ").split(boundary).at(-1)!;
  const before = /%\s+LTM against\s+/i.test(left) ? clause.replace(/^\s*LTM against\s+/i, "") : clause;
  const after = right.split(boundary)[0]!.split(comparison)[0]!;
  const qualifier = /(?:^|[.;!?\n])\s*((?:(?:in|under|for) )?(?:the )?(?:(?:base|upside|downside|bull|bear) case|fy\s*\d{4})),\s*[^,;.!?\n]*$/i.exec(left)?.[1] ?? "";
  return { before, after, local: [qualifier, before, after].join(" ").trim() };
}

/** Check explicit ownership even if the original label matcher would take the
 * amount without a metric (e.g. a price or a multiple followed by "EBITDA"). */
export function roleMatches(text: string, start: number, end: number) {
  const { before, after, local } = localClaim(text, start, end);
  const multiple = /[x×]$/i.test(text.slice(start, end));
  const money = /[$£€¥₹₩]/.test(text.slice(start, end));
  const quoted = money && (/^\s*(?:the )?price (?:is|was|stands at)\s*$/i.test(before) || /\b(?:share price|closing price|market price|quote|close)\s+(?:is|was|of|at|stands at)\s*$/i.test(before)
    || /^\s+(?:share price|closing price|market price|quote|close)\b/i.test(after));
  const projected = !/\bfrom\s*$/i.test(before) && (/\b(?:forecasts?|project(?:s|ed)?|expect(?:s|ed)?)\s+(?:the )?(?:revenue|sales|net income|ebitda|cash flow)\b/i.test(before)
    || /\b(?:revenue|sales|net income|ebitda|cash flow)(?: growth| margin)? (?:is |are )?(?:forecast|projected|expected) (?:at|to be)\b/i.test(before));
  const dated = /\bLTM [a-z]{3,9} \d{4}\b/i.exec(local)?.[0];
  const datedMeasure = /\b(revenue|ebitda|net income|net debt|free cash flow) LTM\b/i.exec(before)?.[1];
  const fiscalPair = /\breported returns\b/i.test(text.slice(Math.max(0, start - 90), start))
    && /^\s+and [-−]?[\d.]+% in fiscal \d{4} and \d{4}\b/i.test(text.slice(end));
  return (label: string) => {
    if (fiscalPair && !/^ROE FY/.test(label)) return false;
    if (dated && !label.toLowerCase().includes(dated.toLowerCase())) return false;
    if (datedMeasure && !label.toLowerCase().includes(datedMeasure.toLowerCase())) return false;
    if (quoted && /\b(?:base|upside|downside) case (?:is|of|at) (?:the )?$/i.test(before)) return false;
    if (money && /\bvalue per share (?:is|of|at)\s*$/i.test(before) && /\benterprise value\b/i.test(label)) return false;
    if (money && /^DCF value per share with WACC/i.test(label)
      && /\b(?:(?:base|upside|downside) DCF(?: value(?: per share)?)?|DCF value per share) (?:is|of|at|gives)\s*$/i.test(before)) return false;
    if (multiple && label === "Caveat on valuation reliability" && /\btrades at\s*$/i.test(before)) return false;
    if (quoted && !/^share price\b/i.test(label)) return false;
    if (projected && /\b(?:LTM|historical|last twelve months)\b/i.test(label)) return false;
    if (multiple && /\btrade(?:s|d)? at\b/i.test(before) && !/median/i.test(before) && peers.test(before) !== peers.test(label)) return false;
    if (multiple && /^(?:Precedent methodology|Caveat on valuation reliability)$/i.test(label) && /\bpeers?\s+(?:trade|trades|are|at)\b/i.test(before)) return false;
    if (money && (/^\s+peer median\b/i.test(after) || /\bpeer median (?:is|of|at)\s*$/i.test(before)) && !peers.test(label)) return false;
    return true;
  };
}

// Only these fixed formats in multi-amount facts identify the role of a
// particular amount. Never pool all nearby nouns as aliases for its metric.
export function amountLabel(label: string, value: string, start: number, end: number) {
  const left = value.slice(0, start), right = value.slice(end);
  if (/^ROE,/.test(label)) {
    const year = /\bfiscal years (?:\d{4} [-−]?[\d.]+%, )*(\d{4}) $/.exec(left)?.[1];
    if (year) return "ROE FY" + year;
    if (/^ LTM\b/.test(right)) return "ROE LTM";
  }
  if (label === "Data note" && /^The fourth quarter implied by FY\d{4} revenue/.test(value)) {
    if (/first three quarters is $/.test(left)) return "Implied Q4 revenue share";
    if (/against $/.test(left) && /^ the year before/.test(right)) return "Prior Q4 revenue share " + value.match(/FY\d{4}/)![0];
  }
  if (label === "Note on the starting assumptions") {
    const step = /FY(\d{4}) to FY(\d{4}), revenue up $/.exec(left);
    if (step) return "Revenue growth FY" + step[1] + " to FY" + step[2];
    if (/5-year average's \(operating margin $/.test(left)) return "Average operating margin";
    if (/not the last twelve months' \($/.test(left) && /operating margin/.test(left)) return "LTM operating margin";
    if (/^Historical revenue growth .* is held to $/.test(left) && /^ for the first projected year/.test(right)) return "Projected revenue growth, first year, base case";
  }
  if (label === "Data note" && /^Abandoned in-process R&D/.test(value)) {
    const year = /Fiscal (\d{4}), $/.exec(left)?.[1];
    if (year && /^m\b/.test(right)) return "Abandoned in-process R&D FY" + year;
  }
  if (label === "Combined ratio, whole company (derived)") {
    if (!left && /^ LTM/.test(right)) return "Combined ratio LTM";
    if (/5-year median $/.test(left)) return "Combined ratio median";
  }
  if (label === "ROE excluding AOCI" && !left && /^ LTM/.test(right)) return "ROE excluding AOCI LTM";
  if (label === "Starting and terminal ROE" && / to $/.test(left)) return "Terminal ROE";
  if (label === "Caveat on valuation reliability") {
    if (/^The (?:default DCF|headline \(\$[\d,.]+ a share\)) is $/.test(left) && /^ the share price/.test(right)
      && !/on the comparables/.test(right)) return "DCF to price";
    if (/market value is $/.test(left) && /^ EBITDA\b/.test(right)) return "Market EV / EBITDA";
    if (/EBITDA against the DCF's $/.test(left)) return "DCF EV / EBITDA";
  }
  if (label === "Precedent methodology" && /^EV \/ EBITDA: .*deals are above $/.test(left) && /^ and are left out/.test(right)) return "Precedent exclusion EV / EBITDA";
  if (label === "Caveat on the buyout" && /^ (?:million|billion) of enterprise value/.test(right)) return "Buyout enterprise value";
  if (label === "Note on the starting assumptions" && /^ (?:million|billion) dollars of revenue\b/.test(right)) return "Revenue";
  return label;
}

/** Retry only explicit, bounded descriptions, using the same label checks
 * after expanding the few supported synonyms. No generic prose fallback. */
export function claimMatchesAgain(text: string, start: number, end: number, issuer: string, ticker?: string) {
  const { before, after, local } = localClaim(text, start, end);
  const amount = text.slice(start, end);
  const multiple = /[x×]$/i.test(amount);
  const namedCase = (/^\s+in the (base|upside|downside)\b/i.exec(after) ?? /\b(base|upside|downside|bull|bear)\b/i.exec(local))?.[1]?.toLowerCase();
  const growth = /\b(?:compounds?|grows?|grew) (?:revenue|sales)\b|\b(?:revenue|sales) (?:grows?|compounds?|grew)\b/i.test(local);
  const metric = local.match(phrases)?.at(-1);
  const namedPeriods = periods(local);
  const year = /\b(first|opening|final)[ -]year\b/i.exec(local)?.[1]?.toLowerCase();
  const implied = /impli(?:es|ed)|reverse dcf/i.test(local);
  const sentence = text.slice(Math.max(0, start - 200), start).split(/\.(?!\d)|[;!?\n]/).at(-1)!;
  const following = text.slice(end, end + 120).split(/\.(?!\d)|[;!?\n]/)[0]!;
  const bare = /^\d+$/.test(amount);
  // A pair listed in chronological order supplies the second figure's
  // fiscal year. Do not let a single amount match either year of a range.
  const firstInPair = /\breported returns\b/i.test(sentence)
    && /^\s+and [-−]?[\d.]+% in fiscal (\d{4}) and \d{4}\b/i.exec(following)?.[1];
  const paired = firstInPair || /\breported returns\b.*[-−]?[\d.]+% and\s*$/i.test(sentence)
    && /^\s+in fiscal \d{4} and (\d{4})\b/i.exec(following)?.[1];
  if (paired) namedPeriods.splice(0, namedPeriods.length, "fy" + paired);
  return (label: string) => {
    if (namedPeriods.some(p => !periods(label).includes(p))) return false;
    if (label === "Combined ratio median") return !namedCase && !year && /combined ratio/i.test(sentence) && /five-year median of\s*$/i.test(before);
    if (!namedCase && !year && !peers.test(local) && !deals.test(local)) {
      if (label === "Implied Q4 revenue share") return /implied fourth-quarter revenue is\s*$/i.test(before) && /^\s+of the year\b/i.test(after);
      if (label.startsWith("Prior Q4 revenue share ")) return /fourth-quarter revenue implied by FY\d{4}/i.test(sentence)
        && namedPeriods.length === 1 && /^\s+the year before\b/i.test(after);
      if (label.startsWith("Revenue growth FY")) return sentence.toLowerCase().includes(label.slice("Revenue growth ".length).toLowerCase())
        && /revenue rose\s*$/i.test(before);
      if (label === "Average operating margin") return /five-year average operating margin of\s*$/i.test(before);
      if (label === "LTM operating margin") return /five-year average operating margin/i.test(sentence) && /last twelve months'\s*$/i.test(before);
    }
    // A specifically named input can be used in the base model. A
    // sensitivity or an unlabeled valuation cannot stand in for that input.
    if ((!namedCase || namedCase === "base") && !year && !peers.test(local) && !deals.test(local)) {
      if (label === "DCF discount rate (WACC)" && (/\bwacc of\s*$/i.test(before) || /^\s+WACC\b/i.test(after))) return true;
      if (label === "DCF terminal growth rate" && /^\s+terminal growth\b/i.test(after)) return true;
      if (label === "DCF to price" && /\b(?:base|default|headline) DCF\b/i.test(before) && /^\s+the (?:share )?price\b/i.test(after)) return true;
    }
    if (namedCase === "base" && label === "Buyout entry multiple of EBITDA" && /^\s+entry multiple\b/i.test(after)
      && /buyout|sponsor/i.test(sentence) && /in the base case at an?\s*$/i.test(before)) return true;
    if (namedCase === "base" && label === "DCF EV / EBITDA" && /against\s*$/i.test(before)
      && /^\s+implied by the base DCF\b/i.test(after)) return true;
    if (/^Share price\b/i.test(label) && !year && /^\s+the (?:price|quote) sits\b/i.test(after) && /^\s*at\s*$/i.test(before)) return true;
    if (namedCase && !label.toLowerCase().includes(namedCase + " case")) return false;
    if (year && !/^\s+the price implies\b/i.test(after) && !label.toLowerCase().includes((year === "final" ? year : "first") + " year")) return false;
    if (/^Share price\b/i.test(label) && !year) {
      return /\b(?:share price|quote) (?:of|is|at)\s*$/i.test(before) || /^\s+(?:share price|quote|price)\s+(?:sits?|stands?|trades?)\b/i.test(after)
        || (/\bat\s*$/i.test(before) && /^\s+the (?:price|quote)\b/i.test(after))
        || /reverse dcf asks what yearly revenue growth would justify\s*$/i.test(before);
    }
    if (label.startsWith("Yearly revenue growth the share price implies") && /revenue would have to rise\s*$/i.test(before)
      && /^\s+a year on the DCF's other assumptions/i.test(after) && /close that gap with growth alone/i.test(sentence)) return true;
    if (label === "Projected revenue growth, first year, base case" && /\b(?:base case starts at|revenue growth stays near the)\s*$/i.test(before)
      && /^\s+(?:in the first projected year|starting point)\b/i.test(after)) return true;
    if (/^Projected EBITDA margin, final year/.test(label) && /\bmargins?\b/i.test(sentence)
      && /\bLTM (?:margin|level)\b/i.test(sentence) && /\bfall\b/i.test(sentence) && /^\s+(?:as modeled|by the final year)\b/i.test(after)) return true;
    if (/^EBITDA margin, LTM/.test(label) && /^\s+LTM margin on EBITDA\b/i.test(after)) return true;
    if (label === "Terminal ROE" && /\broe from [\d.]+% to\s*$/i.test(sentence) && /^\s+by year 10\b/i.test(after)) return true;
    if (label === "ROE LTM" && /\bROE\b/i.test(sentence) && /last twelve months show\s*$/i.test(before)) return true;
    if (label === "ROE excluding AOCI LTM") return /roe excluding aoci/i.test(sentence) && /^\s+LTM\b/i.test(after);
    if (label === "Combined ratio LTM") return /combined ratio/i.test(local) && /^\s+LTM\b/i.test(after);
    if (label === "Premiums earned growth") return /premiums earned growth (?:around|of|at)\s*$/i.test(before) && /^\s+LTM\b/i.test(after);
    if (label.startsWith("Abandoned in-process R&D FY")) return /abandoned in-process R&D/i.test(local) && namedPeriods.length === 1;
    if (paired) return label === "ROE FY" + paired;
    if (label.startsWith("Yearly revenue growth the share price implies") && /^\s+the price implies\b/i.test(after)
      && /revenue growth/i.test(sentence) && !namedCase && !/projected|forecast/i.test(before)) return true;
    if (label === "Precedent transactions: eligible deals" && bare && /\bof\s*$/i.test(before)
      && /^\s+(?:EV \/ EBITDA )?deals\b/i.test(after) && /\b(?:precedent|excluded from the EBITDA measure)\b/i.test(sentence + following)) return true;
    if (label === "Precedent exclusion EV / EBITDA" && multiple && /\babove\s*$/i.test(before)
      && /\bdeals?\b/i.test(sentence) && /\b(?:left out|excluded?|excludes|not meaningful)\b/i.test(sentence + following)
      && /\bEBITDA\b/i.test(sentence + following)) return true;
    if (label.startsWith("Net debt plus noncontrolling") && /net debt plus noncontrolling interests and preferred stock of\s*$/i.test(sentence)) return true;
    if (label.startsWith("Buyout return to the sponsor") && (!metric || /irr/i.test(before) || /entry multiple earns\s*$/i.test(before)) && namedCase && /\b(?:irrs?|sponsor|buyout|returns)\b/i.test(sentence)
      && (/\birrs?\b/i.test(before) || /^\s+in the (?:upside|downside|base)\b/i.test(after))) return true;
    if (label === "DCF value per share with WACC one percentage point higher" && /\bWACC\b[^\n]{0,80}\.\s+One point lower/i.test(text.slice(Math.max(0, start - 150), start)) && /one point lower gives \$[\d,.]+ and one point higher gives\s*$/i.test(sentence)) return true;
    if (label === "DCF value per share, base case" && /base DCF gives an enterprise value of \$[\d,]+ million and\s*$/i.test(sentence)
      && /^\s+a share\b/i.test(after)) return true;
    if (label === "Buyout entry multiple of EBITDA" && multiple && /^\s+entry multiple\b/i.test(after) && /buyout|sponsor/i.test(sentence)) return true;
    if (label.startsWith("Buyout exit multiple") && multiple && /\b(?:exit of|exiting at)\s*$/i.test(before) && /buyout|sponsor/i.test(sentence)) return true;
    if (label === "Buyout enterprise value" && /enterprise value/i.test(local) && /buyouts?/i.test(sentence + following)) return true;
    if (/^Compound annual revenue growth/.test(label) && /\bdcf's\s*$/i.test(before) && /^\s+compound growth\b/i.test(after)) return true;
    if (label === "Deals' median EV / EBITDA" && /\bdeal medians? of\s*$/i.test(before) && /^\s+EBITDA\b/i.test(after)) return true;
    if (forecast.test(local) && !/projected|forecast|first year|final year/i.test(label)) return false;
    if (implied && !/impli(?:ed|es)|reverse dcf/i.test(label)) return false;
    if (multiple) {
      if (label === "Precedent exclusion EV / EBITDA") return deals.test(before) && /above\s*$/i.test(before) && /^\s+EBITDA\b/i.test(after);
      if (label === "Market EV / EBITDA") {
        if (/\b(?:market value is|market's|market prices at)\s*$/i.test(before) && /^\s+EBITDA\b/i.test(after) && !peers.test(before)) return true;
        const subject = /market (?:values|capitalises) (.+?) at (?:about )?$/i.exec(before)?.[1]?.toLowerCase();
        return !!subject && [issuer.toLowerCase(), ticker?.toLowerCase(), "the company"].includes(subject) && /^\s+EBITDA\b/i.test(after);
      }
      if (label === "DCF EV / EBITDA") return /\bdcf's\s*$/i.test(before) || (/against\s*$/i.test(before) && /^\s+in the DCF\b/i.test(after));
      return /^Peers' median EV \/ EBITDA$/i.test(label) && /\bpeers\b/i.test(before) && /median/i.test(before) && /^\s+EBITDA\b/i.test(after);
    }

    if (/^ROE\b/i.test(label)) return /\b(?:ROE|return on equity)\b/i.test(local) && namedPeriods.length === 1;
    if (label === "Prior-year reserve development") return /reserve development/i.test(before) && /^ points of premium/i.test(after);
    if (peers.test(local) || deals.test(local)) return false;
    if (growth) return /\brevenue growth\b/i.test(label) && (year ? /projected/i : /compound annual/i).test(label);
    if (/^DCF value per share,/.test(label) && namedCase && /^\s+in the (?:downside|upside|base) case/i.test(after)
      && /\b(?:scenario range|DCF per-share values)\b/i.test(sentence)) return true;
    if (!metric) {
      if (/\birr\b/i.test(label)) return !!namedCase && /\b(?:irrs?|returns|buyout|sponsor)\b/i.test(sentence) && (/\bin the (?:downside|upside|base)\b/i.test(after) || /\b(?:downside|upside|base)'s\s*$/i.test(before));
      if (/^DCF value per share,/i.test(label)) return !!namedCase && /[$£€¥₹₩]/.test(amount)
        && /\b(?:dcf|cash-flow model|wacc|share price|scenario range)\b/i.test(sentence + following);
      return false;
    }
    const measure = metrics.find(p => p.test(metric));
    if (!label.match(phrases)?.some(p => metrics.find(m => m.test(p)) === measure)) return false;
    if (/\bgrowth\b/i.test(local) && !/growth/i.test(label)) return false;
    if (/^DCF value per share with/i.test(label)) return false;
    // Only a named comparison, accounting form, or the supported dollar
    // wording needs a second reading for a plain metric.
    return amount.includes("(") || comparison.test(text.slice(end, end + 80).split(boundary)[0]!)
      || (label === "Revenue" && /\bof revenue\b/i.test(after));
  };
}
