"use client";

import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import type { ExhibitNote } from "@/workspace/caveats";
import { longDate, multiple, perShare } from "@/workspace/format";
import { ACQUIRER_LENGTH, DEAL_COLUMNS, dealRows, IMPLIED_COLUMNS, precedentImpliedRows } from "./tables";
import { useBank } from "./useBank";

/** Reference marks a to z, then aa, ab and on, as the operating deal table's. */
const noteMark = (index: number): string => {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  return index < 26 ? letters[index]! : noteMark(Math.floor(index / 26) - 1) + letters[index % 26]!;
};

/** Bank deals: the adviser's P/TBV, P/E (with its basis) and core deposit premium, each opening its merger filing. */
export function BankPrecedents() {
  const { company, results, context } = useBank();
  const name = company.identity.name;
  const deals = context.deals.filter((deal) => deal.kind === "bank");
  const implied = useMemo(() => precedentImpliedRows(results, deals), [results, deals]);
  // Each deal's row is marked with a letter keyed to its filing at the foot of the table, with a link to it.
  const { rows, notes } = useMemo(() => {
    const byId = new Map(deals.map((deal) => [deal.id, deal]));
    const marks: ExhibitNote[] = [];
    const marked: SheetRow[] = dealRows(deals, ACQUIRER_LENGTH).map((row, i) => {
      const deal = byId.get(row.key)!;
      const mark = noteMark(i);
      marks.push({
        mark,
        text: (
          <>
            {deal.target}: {deal.filing.form}, filed {longDate(deal.filing.filed)}.{" "}
            <a href={deal.filing.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-claret underline hover:no-underline">
              Open the filing on sec.gov
              <ExternalLink aria-hidden size={11} strokeWidth={1.75} />
            </a>
          </>
        ),
      });
      return { ...row, marks: [mark] };
    });
    return { rows: marked, notes: marks };
  }, [deals]);

  const ptbv = results.precedents.priceToTangibleBook;
  const years = deals.map((deal) => Number(deal.announced.slice(0, 4)));
  const span = years.length ? `${Math.min(...years)} to ${Math.max(...years)}` : "";
  const statedPtbv = deals.filter((deal) => typeof deal.multiples.priceToTangibleBook === "number").length;
  const title = ptbv
    ? `${ptbv.statistics.count} bank deals from ${span} paid a median ${multiple(ptbv.statistics.median, 2)} tangible book, which puts ${name} at ${perShare(ptbv.low)} to ${perShare(ptbv.high)} a share`
    : statedPtbv >= 3 && results.figures?.tangibleBookPerShare == null
      ? `${statedPtbv} bank deals state a P/TBV, but ${name} has no tangible book per share to apply it to`
      : deals.length
        ? `Fewer than three of the ${deals.length} bank deals state a P/TBV: no range is drawn`
      : "No bank deals are in the library yet";
  const forward = deals.filter((deal) => deal.basis?.priceEarnings === "forward").length;
  const noValue = deals.filter((deal) => typeof deal.equityValue !== "number" || !Number.isFinite(deal.equityValue)).map((deal) => deal.target);
  const named = (names: string[]): string => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

  return (
    <>
      <Exhibit
        lead
        title={title}
        description="What acquirers paid for banks, as each target's financial adviser measured it in the merger filing, applied to this bank's own tangible book and earnings per share. A control premium is in every deal price: these are the values a buyer of the whole bank has paid, not where its shares trade."
        source="Source: the deal table below, applied to this bank's latest tangible book and earnings per share."
      >
        {implied.length > 0 ? (
          <div className="max-w-[48rem]">
            <Sheet id="bank-precedents-implied" caption="Value implied by bank deals" columns={IMPLIED_COLUMNS} rows={implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">A range needs at least three deals with the multiple.</p>
        )}
        {forward > 0 && results.precedents.priceEarnings && (
          <p className="mt-3 max-w-[78ch] text-ink-2">
            {forward} of the deals&rsquo; P/E {forward === 1 ? "is" : "are"} on forward earnings and the rest on the last twelve months&rsquo;; the column &ldquo;P / E on&rdquo; says which. The quartiles take them together.
          </p>
        )}
      </Exhibit>

      <Exhibit
        title={deals.length ? `${deals.length} bank deals, each read from its target's merger filing` : "The bank deal library is empty"}
        description="Every multiple is the target's financial adviser's, quoted in the filing. Select a figure to see the adviser's words, or an acquirer for its full name; the letter after each target opens its filing."
        notes={notes}
        source="Source: merger proxies and registration statements on SEC EDGAR. Deal value in $ millions."
      >
        {rows.length > 0 ? (
          <>
            <Sheet compact startAtEnd id="bank-precedents-deals" caption="Bank deals" columns={DEAL_COLUMNS} rows={rows} />
            {noValue.length > 0 && (
              <p className="mt-3 max-w-[78ch] text-ink-2">
                Deal value is a dash for {named(noValue)}: {noValue.length === 1 ? "its merger filing states" : "their merger filings state"} no aggregate value, and the multiples are read without it.
              </p>
            )}
          </>
        ) : (
          <p className="max-w-[60ch] text-ink-2">No bank deals have been read from filings yet.</p>
        )}
      </Exhibit>
    </>
  );
}
