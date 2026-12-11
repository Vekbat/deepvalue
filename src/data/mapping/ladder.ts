// =============================================================================
// THE DEBT MATURITY LADDER, FROM A FILING'S OWN XBRL
// Pure: given the instances of the latest annual report and the 10-Qs since,
// reads each filing's ladder whole (its non-dimensional maturity facts at its
// balance date, a company's own tags included: Prologis tags "after year four"
// as pld:LongTermDebtMaturitiesRepaymentsOfPrincipalAfterYearFour), labels the
// rungs by the years the filing states, checks the sum against the debt the
// same filing states, and takes the latest whole ladder, else the latest one.
// Rungs are never taken from two filings.
// =============================================================================

import type { SourcedValue } from "@/data/model";
import type { InstanceFact } from "@/data/providers/edgar/instance";
import type { SectorKind } from "@/data/sector";
import { LADDER_TOLERANCE, type LadderRung, type MaturityLadder } from "@/data/sector/ladder";

/** The kinds whose sector block carries a maturity ladder. */
export const LADDER_KINDS: readonly SectorKind[] = ["reit"];

export interface LadderFiling {
  accession: string;
  form: string;
  filed: string;
  facts: InstanceFact[];
  /** The registrant, where it is not the company (an accounting acquirer's filing before a reverse acquisition). */
  cik?: string;
}

const ORDINAL: Record<string, number> = { One: 1, Two: 2, Three: 3, Four: 4, Five: 5, Six: 6, Seven: 7, Eight: 8, Nine: 9, Ten: 10 };
/** A maturity concept's local name, standard or a company's own (UDR spells it RepaymentOfPrinciple), and what follows. */
const MATURITY = /^(?:Total)?LongTermDebtMaturit(?:y|ies)(?:RepaymentsOf|RepaymentOf)?(?:Principal|Principle)?(.+)$/;
/** Figures a filing states for its debt as a whole, in the order the check names them. */
const DEBT_TOTALS = ["DebtInstrumentCarryingAmount", "LongTermDebt", "DebtLongtermAndShorttermCombinedAmount", "NotesPayable"];
const DEBT_PARTS = ["SecuredDebt", "UnsecuredDebt"];

type Place = { kind: "remainder" } | { kind: "year"; n: number } | { kind: "after"; n: number | null };

function placeOf(rest: string): Place | null {
  if (/^(?:In)?RemainderOfFiscalYear$/.test(rest)) return { kind: "remainder" };
  if (/^InNext(?:Rolling)?TwelveMonths$/.test(rest)) return { kind: "year", n: 1 };
  const year = /^In(?:Rolling)?Year(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)$/.exec(rest);
  if (year) return { kind: "year", n: ORDINAL[year[1]!]! };
  const after = /^(?:InRolling)?AfterYear(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)$/.exec(rest);
  if (after) return { kind: "after", n: ORDINAL[after[1]!]! };
  if (/^Thereafter$/.test(rest)) return { kind: "after", n: null };
  return null;
}

const localName = (concept: string): string => concept.slice(concept.indexOf(":") + 1);
const prefixOf = (concept: string): string => concept.slice(0, concept.indexOf(":"));
const plain = (fact: InstanceFact): boolean => !fact.start && fact.unit === "USD" && fact.value !== null && Object.keys(fact.dimensions).length === 0;

/** True for a fact the ladder reads: a maturity rung or a figure for the debt as a whole. For the instance reader's keep filter. */
export const isLadderFact = (fact: InstanceFact): boolean =>
  plain(fact) && (MATURITY.test(localName(fact.concept)) || (prefixOf(fact.concept) === "us-gaap" && [...DEBT_TOTALS, ...DEBT_PARTS].includes(localName(fact.concept))));

const addYears = (date: string, years: number): string => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
const dayAfter = (date: string): string => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const money = (value: number): string => `${(value / 1e6).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}m`;

/** The end of the fiscal year a date falls in, from the company's fiscal year end ("1231"). */
function fiscalYearEnd(date: string, fiscalYear: string | null): string {
  const mmdd = fiscalYear && /^\d{4}$/.test(fiscalYear) ? `${fiscalYear.slice(0, 2)}-${fiscalYear.slice(2)}` : "12-31";
  const candidate = `${date.slice(0, 4)}-${mmdd}`;
  return candidate >= date ? candidate : addYears(candidate, 1);
}

export interface LadderOptions {
  /** The company's fiscal year end, "MMDD" as the SEC's submissions give it; null for December. */
  fiscalYearEnd: string | null;
  /** The balance sheet's total debt at a date, where the statements have one. */
  totalDebtAt: (date: string) => SourcedValue | null;
}

/** One filing's ladder, or null when it states none. `filing` is the filing's index in CompanyFinancials.filings. */
export function ladderOfFiling(source: LadderFiling, filing: number, options: LadderOptions): MaturityLadder | null {
  const rows = source.facts
    .filter(plain)
    .map((fact) => {
      const match = MATURITY.exec(localName(fact.concept));
      const place = match ? placeOf(match[1]!) : null;
      return place ? { fact, place } : null;
    })
    .filter((row): row is { fact: InstanceFact; place: Place } => row !== null);
  if (!rows.length) return null;
  const date = rows.reduce((latest, row) => (row.fact.end > latest ? row.fact.end : latest), "");
  // One fact per rung: the standard tag where the filing uses one, else its own.
  const byPlace = new Map<string, { fact: InstanceFact; place: Place }>();
  for (const row of rows.filter((r) => r.fact.end === date)) {
    const key = row.place.kind === "year" ? `year${row.place.n}` : row.place.kind;
    const held = byPlace.get(key);
    if (!held || (prefixOf(held.fact.concept) !== "us-gaap" && prefixOf(row.fact.concept) === "us-gaap")) byPlace.set(key, row);
  }
  const reported = ({ fact }: { fact: InstanceFact }): SourcedValue => {
    const prefix = prefixOf(fact.concept);
    return {
      value: fact.value!,
      source: { kind: "reported", taxonomy: prefix === "us-gaap" ? "us-gaap" : "filing", tag: prefix === "us-gaap" ? localName(fact.concept) : fact.concept, filing, end: date },
    };
  };

  const remainder = byPlace.get("remainder");
  const years = [...byPlace.values()].filter((row) => row.place.kind === "year").sort((a, b) => (a.place as { n: number }).n - (b.place as { n: number }).n);
  const after = byPlace.get("after");
  const yearEnd = fiscalYearEnd(date, options.fiscalYearEnd);
  const calendar = !options.fiscalYearEnd || options.fiscalYearEnd === "1231";
  const yearLabel = (end: string): string => (calendar ? end.slice(0, 4) : `FY${end.slice(0, 4)}`);
  // Laid out by fiscal year when the filing states what is left of this one, or when its date is a year end (a 10-K):
  // the first full year is the one after the date's. A filing with a remainder line and no "next twelve months" calls
  // that year its year two (Crown Castle), so its years count from the first it states.
  const byYear = Boolean(remainder) || date === yearEnd;
  const first = remainder && years.length ? (years[0]!.place as { n: number }).n : 1;
  const yearsOn = (n: number): number => (remainder ? n - first + 1 : n);
  const lastYear = years.length ? (years.at(-1)!.place as { n: number }).n : 0;

  const rungs: LadderRung[] = [];
  if (remainder) rungs.push({ kind: "remainder", label: `Rest of ${yearLabel(yearEnd)}`, from: dayAfter(date), to: yearEnd, value: reported(remainder) });
  for (const row of years) {
    const k = yearsOn((row.place as { n: number }).n);
    const base = byYear ? yearEnd : date;
    const to = addYears(base, k);
    rungs.push({ kind: "year", label: byYear ? yearLabel(to) : `Twelve months to ${to}`, from: dayAfter(addYears(base, k - 1)), to, value: reported(row) });
  }
  if (after) {
    const n = (after.place as { n: number | null }).n ?? lastYear;
    const base = byYear ? yearEnd : date;
    const from = addYears(base, yearsOn(n));
    rungs.push({ kind: "after", label: `After ${byYear ? yearLabel(from) : from}`, from: dayAfter(from), to: null, value: reported(after) });
  }

  const sum = rungs.reduce((acc, rung) => acc + rung.value.value, 0);
  const total: SourcedValue = { value: sum, source: { kind: "derived", formula: `Sum of the ladder's ${rungs.length} rungs as ${source.form} ${source.accession} states them at ${date}` } };

  // What the filing states for its debt at the same date, and the balance sheet's total debt.
  const stated = (name: string): InstanceFact | undefined => source.facts.find((fact) => plain(fact) && fact.end === date && fact.concept === `us-gaap:${name}`);
  const references: { value: SourcedValue; what: string }[] = [];
  for (const name of DEBT_TOTALS) {
    const fact = stated(name);
    if (fact) references.push({ value: { value: fact.value!, source: { kind: "reported", taxonomy: "us-gaap", tag: name, filing, end: date } }, what: `${name} in the same filing` });
  }
  const parts = DEBT_PARTS.map(stated);
  if (parts.every(Boolean)) {
    const value = parts.reduce((acc, fact) => acc + fact!.value!, 0);
    references.push({ value: { value, source: { kind: "derived", formula: `${DEBT_PARTS.join(" + ")} as the same filing states them at ${date}` } }, what: "secured plus unsecured debt in the same filing" });
  }
  const balance = options.totalDebtAt(date);
  if (balance) references.push({ value: balance, what: "total debt on the balance sheet" });
  const gap = (reference: number): number => (reference > 0 ? Math.abs(sum / reference - 1) : Number.POSITIVE_INFINITY);
  const within = references.filter((reference) => gap(reference.value.value) <= LADDER_TOLERANCE).sort((a, b) => gap(a.value.value) - gap(b.value.value))[0];
  const shown = within ?? (balance ? references.at(-1)! : references[0]);
  const complete = Boolean(within);
  const note = !shown
    ? `The rungs sum to ${money(sum)}; the filing states no debt at ${date} to check them against, so each rung's share of the total is not shown.`
    : complete
      ? `The rungs sum to ${money(sum)}, within ${LADDER_TOLERANCE * 100}% of ${shown.what} at ${date} (${money(shown.value.value)}).`
      : `The rungs sum to ${money(sum)}, ${Math.round((sum / shown.value.value) * 100)}% of ${shown.what} at ${date} (${money(shown.value.value)}): the filing's ladder is incomplete, so each rung's share of the total is not shown.`;
  return { date, filing, form: source.form, rungs, total, against: shown?.value ?? null, complete, note };
}

/**
 * The ladder to show, from the latest annual report and the 10-Qs since: the latest filing whose ladder is whole (its
 * rungs within LADDER_TOLERANCE of the debt it states), else the latest that states one. Null when none does.
 * `filingNumber` registers the chosen filing in CompanyFinancials.filings.
 */
export function readMaturityLadder(filings: LadderFiling[], options: LadderOptions & { filingNumber: (filing: LadderFiling) => number }): MaturityLadder | null {
  const read = filings
    .map((filing) => ({ filing, ladder: ladderOfFiling(filing, -1, options) }))
    .filter((entry): entry is { filing: LadderFiling; ladder: MaturityLadder } => entry.ladder !== null)
    .sort((a, b) => b.ladder.date.localeCompare(a.ladder.date) || b.filing.filed.localeCompare(a.filing.filed));
  const chosen = read.find((entry) => entry.ladder.complete) ?? read[0];
  return chosen ? ladderOfFiling(chosen.filing, options.filingNumber(chosen.filing), options) : null;
}
