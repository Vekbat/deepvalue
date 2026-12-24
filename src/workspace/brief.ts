import { AI_LABEL } from "@/ai/modelName";
import type { Fact, Memo, MemoRequest } from "@/ai/memo";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorKind } from "@/data/sector";
import { MULTIPLE_LABEL } from "@/engines/comps/engine";
import { discountStress } from "@/engines/dcf/engine";
import { headlineWithComps } from "./lens";
import type { KindHeadline, KindMemoFact } from "./kinds/types";
import type { MemoFactsInput } from "./memoFacts";
import { longDate, percent, perShare } from "./format";
import { caseValuationNotice } from "./valuationNotice";
import { carriedFrom, contained, day, heldFor, heldValuation, holdParts, holdReason, holdTitle, type FilingHold } from "@/data/universe/filingHolds";
import type { DatedPin, MemoBasis } from "./datedMemo";
import type { SlotRecord, SlotText } from "./slotMemo";

export interface SavedBrief {
  digest: string;
  savedOn: string;
  model: string | null;
  reviewedBy?: string;
  reviewDigest?: string;
  memo: Memo;
  /** A memo written in slots: its template and the source of each figure (slotMemo.ts). `memo` is the same in plain words. */
  slots?: SlotRecord;
}

// Changing the copy, evidence or attribution requires a fresh review. A memo the memo lane rewrote also binds its whole
// basis (what its stale rules read once it is dated: CIK, name, method, multiple, latest report, transaction note), so
// no field of it can change without a fresh review. The Dec 11 set's records carry no basis of their own (theirs is
// fixed by the basis file's checksum, memoBasis.ts) and keep the original key. A slot memo binds its template and its
// figures' sources as well.
export function reviewKey(ticker: string, brief: SavedBrief & { basis?: MemoBasis }) {
  const key: unknown[] = [ticker, brief.digest, brief.savedOn, brief.model, brief.reviewedBy, brief.memo];
  if (brief.slots !== undefined) return JSON.stringify([...key, brief.basis ?? null, brief.slots]);
  return JSON.stringify(brief.basis === undefined ? key : [...key, brief.basis]);
}

// Keep the edited text in one place. Each refreshed snapshot either pins an
// approved revision or stores a deterministic interpretation for that issuer.
// The interpretation keeps a dated pin to the reviewed memo it replaced: shown
// beneath it as dated research, or withdrawn with its stale reasons (datedMemo.ts).
export type PublishedBrief = { digest: string; reviewDigest: string } | (SavedBrief & { reviewReasons?: string[]; dated?: DatedPin });

export async function resolveBrief(ticker: string, entry?: PublishedBrief, draft?: SavedBrief): Promise<SavedBrief | undefined> {
  if (!entry) return undefined;
  if ("memo" in entry) return entry.model === null ? entry : undefined;
  if (!draft?.model || !draft.reviewedBy || draft.digest !== entry.digest || draft.reviewDigest !== entry.reviewDigest) return undefined;
  return await digestOf(reviewKey(ticker, draft)) === entry.reviewDigest ? draft : undefined;
}

/** A brief as a page receives it: of a slot memo's record, only what the page reads. */
export type PublicBrief = Omit<SavedBrief, "slots"> & { slots?: SlotText };

/** Project only public fields after checking the original, signed attribution. */
export function publicBrief(brief?: SavedBrief): PublicBrief | undefined {
  if (!brief) return undefined;
  const { digest, savedOn, memo, slots } = brief;
  return {
    digest, savedOn, memo, ...(slots ? { slots: { text: slots.text, figures: slots.figures } } : {}),
    model: brief.model ? AI_LABEL : null,
    ...(brief.model && brief.reviewedBy ? { reviewedBy: AI_LABEL } : {}),
  };
}

/**
 * A reviewed memo as the browser receives it: generic attribution, and the
 * exact evidence key it was written from. The memo is shown only while the
 * open model produces that same key, compared directly, so the first render
 * never shows a memo the model has moved away from.
 */
export type SavedMemo = PublicBrief & { evidence: string };

/** The saved memo, if the model on screen still produces the evidence it was written from. */
export function matchingMemo(saved: SavedMemo | undefined, key: string, facts: Fact[]): SavedMemo | undefined {
  return saved && saved.evidence === evidenceKey(key, facts) ? saved : undefined;
}

export function memoByline(brief?: PublicBrief) {
  if (!brief) return "Model brief";
  if (!brief.model) return "Saved model brief";
  return brief.reviewedBy ? "Saved AI memo · Reviewed by AI" : "Saved AI memo";
}

// A snapshot is specific to the issuer and its evidence, including warnings,
// peer membership, price date and the displayed reporting basis.
export function evidenceKey(ticker: string, facts: Fact[]) {
  return JSON.stringify([ticker, facts.map(({ label, value }) => [label, value])]);
}

export function validBriefQuote(ticker: string, quote: MarketQuote): boolean {
  if (quote.ticker !== ticker || !Number.isFinite(quote.price) || quote.price <= 0) return false;
  if (quote.manual) return true;
  const date = Date.parse(quote.asOf + "T00:00:00Z");
  return !!quote.source?.trim() && /^\d{4}-\d{2}-\d{2}$/.test(quote.asOf) &&
    Number.isFinite(date) && new Date(date).toISOString().startsWith(quote.asOf);
}

const DATES = /\b(?:\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2}, \d{4})\b/gi;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The calendar day a date names, as YYYY-MM-DD, whichever of the two forms it is written in: 2026-11-16 or Nov 16, 2026. */
function dayOf(date: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return date;
  const match = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4})$/i.exec(date);
  const month = match ? MONTHS.indexOf(match[1]!.toLowerCase()) + 1 : 0;
  return month ? `${match![3]}-${String(month).padStart(2, "0")}-${match![2]!.padStart(2, "0")}` : null;
}

// The numeric reader deliberately treats dates as prose. A published date
// still needs a source, either the quote date or an explicit dated fact. The
// same day counts in either form the reader reads: a fact's 2026-11-16 supports
// "Nov 16, 2026" in a memo, which is how the memo is asked to write dates.
export function unsupportedDates(text: string, evidence: Pick<MemoRequest, "facts" | "asOf">) {
  const dates = text.match(DATES) ?? [];
  if (!dates.length) return [];
  const given = [evidence.asOf, longDate(evidence.asOf), ...evidence.facts.flatMap(f => [f.label, f.value])];
  const days = new Set(given.flatMap(value => value.match(DATES) ?? []).map(dayOf));
  return dates.filter(date => !given.some(value => value.includes(date)) && !(dayOf(date) !== null && days.has(dayOf(date))));
}

export async function digestOf(key: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

const section = (heading: string, ...paragraphs: string[]) => ({ heading, paragraphs });

function diligence(industry: string) {
  if (/semiconductor|electronic component/i.test(industry)) return "Compare shipments with inventory and purchase commitments. If inventories build faster than sales, test a slower utilization ramp before accepting the projected margin.";
  if (/chemic|plastic|industrial gas/i.test(industry)) return "Separate volume from price and feedstock pass-through in the segment bridge. Higher sales from passing on input costs would do little to cover the cost of new capacity.";
  if (/software|programming|computer services|data processing/i.test(industry)) return "Compare the growth in contracted revenue with cash collections and capitalized costs. A longer billing cycle could consume cash even if reported margins hold.";
  if (/pharma|biolog|medicin/i.test(industry)) return "Separate recurring product revenue from milestone payments, then compare the remaining cash generation with research commitments. A single licensing receipt can disguise a funding gap.";
  if (/retail|store|restaurant/i.test(industry)) return "Separate sales at existing locations from expansion. Check whether inventory and lease commitments are rising faster than gross profit before crediting new sales with mature margins.";
  if (/oil|gas extraction|petroleum|mining/i.test(industry)) return "Split realized prices from production volumes. Rebuild cash flow after the spending required to maintain output before capitalizing a favorable point in the commodity cycle.";
  return "Compare operating cash flow with operating profit in the next filing. If receivables or inventory absorb the improvement, increase the working capital requirement and rerun the valuation.";
}

/** Local interpretation of explicit model tests. Never attributed to an AI writer. */
export function modelBrief({ subject, results, comps, lens, quote, company }: MemoFactsInput): Memo {
  const name = company.identity.name;
  const base = results.dcf.base;
  const years = base.projectedFinancials;
  const first = years[0];
  const last = years.at(-1);
  const sections: Memo["sections"] = [];
  const caveats: string[] = [];
  const price = quote?.price;
  const ticker = company.identity.ticker;
  // Withheld exactly as the evidence below it, the Overview and the workbook's Cover: no value per share by any method.
  const withheld = caseValuationNotice(company, lens, subject.ebitda, base, comps.result.implied);
  // Held for an unresolved SEC filing, or contained because its own model or report failed a weekly check (plan P4): the
  // brief states no value. The notice beside it carries the value last published and why it is withheld. A reporting
  // discrepancy, when there is one too, keeps its own caveat.
  if (lens?.filingHold) {
    const hold = lens.filingHold;
    const basis = lens.withheld !== undefined && lens.withheld !== holdReason(hold);
    const from = carriedFrom(hold);
    // Carried forward (scripts/refresh/carried.ts): the values shown are its last good release's, flagged; no new brief.
    if (from) return { headline: `${name} is ${holdTitle(hold).replace(/^Not /, "not ")}`,
      summary: "The model cannot support a base case while " + heldWhile(hold) + ". The statements, price and value shown are the ones " +
        "published " + day(from.asOf) + "; no value is computed from this week's inputs until the review ends.",
      sections, caveats: [holdTitle(hold) + ". The notice gives why and the value published then.",
      ...(basis ? ["The reporting basis also differs from the filing. See the reporting discrepancy in the evidence below."] : [])] };
    return { headline: `${name}'s valuation is withheld pending ${heldFor(hold)}`,
      // The release gate admits a memo without sections only under this opening.
      summary: "The model cannot support a base case while " + heldWhile(hold) + ". No current value per share is stated until " +
        (contained(hold) ? "the hold ends." : "a reviewer records a decision."),
      sections, caveats: [contained(hold)
        ? `Valuation withheld pending ${heldFor(hold)}. The notice gives the value last published and why it is withheld.`
        : "Valuation withheld pending SEC review. The filing notice gives the value last published and the filing awaiting review.",
      ...(basis ? ["The reporting basis also differs from the filing. See the reporting discrepancy in the evidence below."] : [])] };
  }
  if (withheld && !lens?.withheld) {
    return { headline: `Resolve the review before valuing ${name}`,
      // The release gate admits a memo without sections only under this opening.
      summary: "The model cannot support a base case while the figures are under review: the peer valuation the headline depends on is unavailable. Resolve the review before drawing a conclusion from the price.",
      sections, caveats: ["Valuation withheld. See the withholding notice in the evidence below."] };
  }
  if (withheld || !first || !last || base.errors.length) {
    return { headline: `Resolve the reporting basis before valuing ${name}`,
      summary: "The model cannot support a base case on these inputs. Reconcile the reporting currency, share count and period with the filing before drawing a conclusion from the price.",
      sections, caveats: [lens?.withheld ? "Valuation withheld. See the reporting discrepancy in the evidence below." : "The current assumptions do not produce a usable cash flow forecast."] };
  }
  const dcf = base.impliedSharePrice;
  const choice = headlineWithComps(lens, { ltmEbitda: subject.ebitda, terminalShare: base.terminalValue.tvAsPctOfEV, dcfValue: dcf }, comps.result.implied);
  const peer = comps.result.implied.find(r => r.kind === choice.multiple);
  const mid = peer?.mid.perShare;
  const label = MULTIPLE_LABEL[choice.multiple];
  const favorPeers = choice.lead === "comps";
  const stressed = price == null ? null : discountStress(base, results.dcfAssumptions.base, dcf >= price ? 0.01 : -0.01);
  const crosses = price != null && stressed != null && (dcf - price) * (stressed - price) <= 0;
  const split = price != null && mid != null && mid > 0 && dcf > 0 && (dcf - price) * (mid - price) < 0;
  const highInvestment = first.ebitda > 0 && first.capex > first.ebitda / 2;
  const burnsCash = years.every(y => y.ufcf < 0);
  const headline = burnsCash ? `What would turn ${ticker}’s cash flow positive?`
    : lens?.utility ? `How quickly can ${ticker} recover new investment in rates?`
    : lens?.captiveFinance ? `Separate ${ticker}’s lending economics from its industrial returns`
    : lens?.managedCare ? `How much of ${ticker}’s earnings can reach shareholders?`
    : split ? `${ticker} looks cheaper on ${dcf > price! ? "cash flow" : "peer multiples"}. Which comparison holds up?`
    : crosses ? `A shift in the cost of capital changes the case for ${ticker}`
    : highInvestment ? `How much of ${ticker}’s EBITDA survives reinvestment?`
    : price == null ? `What drives ${name}’s standalone value?`
    : dcf < price ? `What would justify the premium at ${name}?` : `How durable is the cash flow behind ${ticker}’s valuation?`;
  let summary = price == null ? "Without a quote, the model can test operating assumptions but cannot measure a market discount." : `The share price is ${perShare(price)}.`;
  if (dcf > 0) summary += ` The base case DCF gives ${perShare(dcf)} per share.`;
  else summary += "The base cash flows leave no positive modeled value for common shareholders. Treat that as a warning about the assumptions rather than a forecast of a wipeout.";
  if (mid != null && mid > 0) {
    summary += ` Applying the peer median ${label} gives ${perShare(mid)}.`;
    if (split) summary += " Averaging the two would hide the question of whether the business converts earnings to cash as effectively as its peers.";
    const lo = peer?.low.perShare, hi = peer?.high.perShare;
    if (price != null && lo != null && hi != null && lo < price && price < hi) {
      summary += " The price falls inside the peer interquartile range, so the median alone makes a weak case for mispricing.";
    }
  } else caveats.push("There is no positive peer median value on the selected basis. Check peer coverage and the claims ahead of equity.");
  if (lens?.review) caveats.push("The valuation is under review. Read the specific reliability warning in the evidence below before using the result.");
  if (favorPeers) {
    sections.push(section("Which earnings deserve a multiple?",
      lens?.utility ? "Cash leaves the business when construction starts. Recovery through customer rates can come much later. Compare allowed returns and the timing of rate approvals before assigning the peer earnings multiple."
      : lens?.managedCare ? "Investments supporting medical claims cannot all be paid out. Check reserve development and the medical cost trend before treating reported earnings as a sustainable base for the peer multiple."
      : lens?.captiveFinance ? "Customer lending mixes financing debt with industrial borrowing. Compare the finance arm’s credit losses and capital needs separately before applying a consolidated earnings multiple."
      : "Start with the peer range and check the cash conversion of its constituents. A median EBITDA multiple will overstate relative value if this business has to spend more than peers to maintain the same earnings."));
  }
  const implied = base.reverseDCF.impliedRevenueCAGR;
  const compound = years.reduce((p,y) => p * (1 + y.revenueGrowthRate), 1);
  if (!burnsCash && price != null && implied != null && implied > 0 && compound > 1 && !lens?.captiveFinance) {
    const forecast = compound ** (1 / years.length) - 1;
    sections.push(section("What the price requires",
      `With the other DCF assumptions fixed, the price implies annual revenue growth of ${percent(implied)}. Base case compound annual revenue growth is ${percent(forecast)}. ` +
      (Math.abs(implied - forecast) < 0.005 ? "Growth alone offers little separation. Test the margin and the timing of investment next."
      : implied > forecast ? "That puts the burden on sustained demand or a better margin. Sales bought through heavier capital spending would weaken the case."
      : "Slower growth could still support the quote if margins hold. The harder test is whether lower volume would also leave fixed costs underabsorbed.")));
  }
  if (dcf > 0 && price != null && stressed != null && stressed > 0) {
    sections.push(section("Cost of capital",
      `Move WACC one percentage point ${dcf >= price ? "higher" : "lower"} and hold operations fixed. The DCF moves to ${perShare(stressed)}. ` +
      (crosses ? "That reaches or crosses the quote. Verify the beta and target leverage before taking a view on operating performance."
      : dcf < price ? "That still leaves the model below the price. A lower hurdle rate of this size cannot explain the premium on its own."
      : "The model stays above the price under that stress. The next risk to test is weaker cash generation.")));
  }
  sections.push(section("What to check in the next filing", burnsCash
    ? "Every forecast year consumes cash. Build a runway from unrestricted cash, recurring losses and committed investment, then test whether new financing would dilute existing holders before break-even."
    : highInvestment && first.revenue > 0
    ? `First-year capital spending absorbs ${percent(first.capex / first.revenue)} of revenue and more than half of projected EBITDA. Split maintenance spending from expansion. Only the latter offers a plausible source of cash relief once projects finish.`
    : diligence(company.identity.sicDescription ?? "")));
  return { headline, summary, sections, caveats };
}

/**
 * The evidence a held specialist's brief is kept with: the hold itself, never the model's current values. Its page
 * shows none of the model evidence while the hold stands, and no memo is written from it (src/app/api/ai/memo).
 */
export function heldFacts(hold: FilingHold): { group: string; label: string; value: string }[] {
  // A filing hold keeps its group and labels; a contained issuer's (plan P4) name the model review instead.
  const group = contained(hold) ? "Valuation hold" : "Filing hold";
  // The reason in bounded parts (holdParts), so no fact exceeds the memo request's limit however many filings and checks
  // hold the issuer; the first part repeats the values last published, stated above.
  const parts = holdParts(hold).slice(1);
  const checks = parts.filter((part) => part.label === "Model review").length;
  let check = 0;
  return [
    { group, label: "Valuation", value: carriedFrom(hold) ? holdTitle(hold) + "." : `Withheld pending ${heldFor(hold)}.` },
    { group, label: "Value last published", value: heldValuation(hold.held) },
    ...parts.map((part) => ({ group, value: part.text,
      label: part.label === "Model review" ? (checks > 1 ? "Why it is withheld, " + ++check + " of " + checks : "Why it is withheld") : part.label })),
  ];
}

/** What a held issuer's brief waits on, in a clause: "a recent SEC filing awaits review" and the rest. */
function heldWhile(hold: FilingHold): string {
  if (hold.carry) return "its " + heldFor(hold) + " is unresolved";
  if (!contained(hold)) return "a recent SEC filing awaits review";
  return hold.events.length ? "a recent SEC filing and the weekly model review are unresolved" : "the weekly model review is unresolved";
}

/**
 * The evidence a specialist brief is written from, for the page (SavedBrief.tsx) and the saved brief (scripts/briefs.ts)
 * alike, so both write the same brief: a held issuer's is the hold, never this week's model facts. The underwriting
 * paragraph follows the evidence (a bank's ROTCE, an insurer's combined ratio), so the model's facts must not pick it.
 */
export function specialistEvidence(facts: readonly KindMemoFact[], hold: FilingHold | null | undefined): KindMemoFact[] {
  return hold ? heldFacts(hold) : [...facts];
}

/**
 * The local brief for a specialist. hold: the issuer is held for an unresolved SEC filing or contained by a failed weekly
 * check (plan P4), so the brief states no value and no comparison with the price; the page's notice carries the last
 * published value and the citations.
 */
export function specialistBrief(kind: SectorKind, head: KindHeadline, price: number | null, facts: Fact[], hold?: FilingHold | null): Memo {
  const has = (pattern: RegExp) => facts.some(f => pattern.test(f.label));
  const [headline, test] = {
    bank: ["What return can the bank earn after retaining capital?", has(/ROTCE the price implies/) ? "Compare the return on tangible equity implied by the price with the terminal return on equity held at the same capital target. Using the reported return on all equity would mix operating performance with the size of the capital buffer. Stress credit losses before counting on buybacks." : "Check the earnings left after rebuilding required capital. A larger balance sheet adds value only if the incremental return covers the cost of equity."],
    insurer: ["How much of the return on book can recur?", has(/Combined ratio/) ? "Compare the loss ratio with reserve development and catastrophe experience on the same underwriting perimeter. A reserve release can improve reported returns without improving current pricing." : "Separate recurring investment spread from changes in asset marks. Check liability guarantees and the cost of replacing surrendered policies before assuming returns on book persist."],
    reit: ["What would support the implied property yield?", has(/outside NOI/) ? "The property valuation omits revenue outside rental income. Estimate the recurring earnings behind those fees before attributing the full difference to property cap rates." : "Compare the cap rate implied by the price with yields on similar properties after adjusting for lease terms. Deduct recurring leasing costs and maintenance spending before treating funds from operations as distributable cash."],
    parts: ["Which parts can support the group valuation?", has(/performance fees/i) ? "Separate fee-related earnings from carried interest. Test the effect of slower fundraising on recurring fees before giving any credit for future realizations." : "Reconcile segment values with corporate costs, holding company debt and minority interests. Check whether distributions from the largest businesses can actually reach the parent before applying a group discount."],
  }[kind] as [string, string];
  const summary = hold ? (carriedFrom(hold)
      ? `${holdTitle(hold)}, pending ${heldFor(hold)}. No value is computed from this week's inputs until the review ends.`
      : contained(hold) || hold.carry
      ? `The valuation is withheld pending ${heldFor(hold)}. No current value per share is stated until the hold ends.`
      : "The valuation is withheld pending SEC review of a recent filing. No current value per share is stated until a reviewer records a decision.")
    : head.perShare == null || price == null ? "A direct price comparison is unavailable. Resolve the missing inputs before interpreting any discount."
    : `At ${perShare(price)}, the shares trade ` + (head.low != null && head.high != null && price >= head.low && price <= head.high
      ? "inside the modeled range. The midpoint alone offers little evidence of mispricing."
      : `${price > head.perShare ? "above" : price < head.perShare ? "below" : "at"} the central estimate. Stress the economics behind that estimate before relying on the gap.`);
  return { headline, summary, sections: [section("The underwriting test",test)], caveats: [] };
}
