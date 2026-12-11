"use client";

import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import type { ExhibitNote } from "@/workspace/caveats";
import { longDate, multiple, perShare } from "@/workspace/format";
import { ACQUIRER_LENGTH, DEAL_COLUMNS, dealRows, IMPLIED_COLUMNS, insurerDeals, precedentImpliedRows } from "./tables";
import { useInsurer } from "./useInsurer";

/** Reference marks a to z, then aa, ab and on, as the operating deal table's. */
const noteMark = (index: number): string => {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  return index < 26 ? letters[index]! : noteMark(Math.floor(index / 26) - 1) + letters[index % 26]!;
};

/** Insurer deals: the adviser's P/B and P/E (with its basis), each opening its merger filing; an honest empty state until there are any. */
export function InsurerPrecedents() {
  const { company, results, context } = useInsurer();
  const name = company.identity.name;
  const deals = useMemo(() => insurerDeals(context.deals), [context.deals]);
  const implied = useMemo(() => precedentImpliedRows(results), [results]);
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

  if (deals.length === 0) {
    return (
      <Exhibit
        lead
        title="No verified insurer deals are saved yet, so no deal range is drawn for this insurer"
        description="Insurer deals are read only from merger filings on SEC EDGAR, each multiple in the target's financial adviser's own words. None has been verified and saved yet."
        source="Source: the insurer deal library, read from merger proxies and registration statements on SEC EDGAR."
      >
        <div className="max-w-[78ch]">
          <Notice>
            The headline and the football field on the Overview do not use deals for {name}: they rest on the excess return and the peers&rsquo; trading multiples. When verified insurer deals are saved, their price to book and price to earnings will be applied here to {name}&rsquo;s own book and earnings per share.
          </Notice>
        </div>
      </Exhibit>
    );
  }

  const pb = results.precedents.priceToBook;
  const years = deals.map((deal) => Number(deal.announced.slice(0, 4)));
  const span = `${Math.min(...years)} to ${Math.max(...years)}`;
  const statedPb = deals.filter((deal) => typeof deal.multiples.priceToBook === "number").length;
  const title = pb
    ? `${pb.statistics.count} insurer deals from ${span} paid a median ${multiple(pb.statistics.median, 2)} book, which puts ${name} at ${perShare(pb.low)} to ${perShare(pb.high)} a share`
    : statedPb >= 3 && results.figures?.bookPerShare == null
      ? `${statedPb} insurer deals state a P/B, but ${name} has no book value per share to apply it to`
      : `Fewer than three of the ${deals.length} insurer deals state a P/B: no range is drawn`;
  const forward = deals.filter((deal) => deal.basis?.priceEarnings === "forward").length;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description="What acquirers paid for insurers, as each target's financial adviser measured it in the merger filing, applied to this insurer's own book and earnings per share. A control premium is in every deal price: these are the values a buyer of the whole insurer has paid, not where its shares trade."
        source="Source: the deal table below, applied to this insurer's latest book and earnings per share."
      >
        {implied.length > 0 ? (
          <div className="max-w-[48rem]">
            <Sheet id="insurer-precedents-implied" caption="Value implied by insurer deals" columns={IMPLIED_COLUMNS} rows={implied} />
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
        title={`${deals.length} insurer ${deals.length === 1 ? "deal" : "deals"}, each read from its target's merger filing`}
        description="Every multiple is the target's financial adviser's, quoted in the filing. Select a figure to see the adviser's words, or an acquirer for its full name; the letter after each target opens its filing."
        notes={notes}
        source="Source: merger proxies and registration statements on SEC EDGAR. Deal value in $ millions."
      >
        <Sheet compact startAtEnd id="insurer-precedents-deals" caption="Insurer deals" columns={DEAL_COLUMNS} rows={rows} />
      </Exhibit>
    </>
  );
}
