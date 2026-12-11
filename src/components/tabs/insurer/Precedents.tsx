"use client";

import { ExternalLink } from "lucide-react";
import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import type { ExhibitNote } from "@/workspace/caveats";
import { longDate, multiple, perShare } from "@/workspace/format";
import { DEAL_FAMILY_WORDS, DEAL_MINIMUM, dealsCounted } from "@/workspace/kinds/insurer";
import { ACQUIRER_LENGTH, DEAL_COLUMNS, dealFlagText, dealRows, IMPLIED_COLUMNS, insurerDeals, leftOutLine, precedentImpliedRows } from "./tables";
import { useInsurer } from "./useInsurer";

/** Reference marks a to z, then aa, ab and on, as the operating deal table's. */
const noteMark = (index: number): string => {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  return index < 26 ? letters[index]! : noteMark(Math.floor(index / 26) - 1) + letters[index % 26]!;
};

/**
 * The deals of the insurer's own line (life, or property and casualty): the adviser's P/B and P/E, with what the P/E's
 * earnings are, each opening its merger filing; an honest empty state until there are any.
 */
export function InsurerPrecedents() {
  const { company, results, context } = useInsurer();
  const name = company.identity.name;
  const line = results.precedents.family;
  const words = DEAL_FAMILY_WORDS[line];
  const deals = useMemo(() => insurerDeals(context.deals, line), [context.deals, line]);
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
    // A deal whose multiple needs a note on its face (Phoenix's distressed sale) takes a second mark, after the filings'.
    const flagged: SheetRow[] = marked.map((row) => {
      const flag = dealFlagText(byId.get(row.key)!);
      if (!flag) return row;
      const mark = noteMark(marks.length);
      marks.push({ mark, text: <>{byId.get(row.key)!.target}: {flag}</> });
      return { ...row, marks: [...(row.marks ?? []), mark] };
    });
    return { rows: flagged, notes: marks };
  }, [deals]);

  if (deals.length === 0) {
    return (
      <Exhibit
        lead
        title={`No verified ${words.many} are saved yet, so no deal range is drawn for this insurer`}
        description={`Insurer deals are read only from merger filings on SEC EDGAR, each multiple in the target's financial adviser's own words, and an insurer is set only beside deals of its own line. None of the ${words.many} has been verified and saved yet.`}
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

  // The lead reads the deals of the insurer's line on the book it is valued on, as its peers are: excluding AOCI for
  // life insurers. Its count and span are the deals that state that multiple. The deals' P/E never leads (it is mostly
  // forward operating or adjusted earnings, applied to trailing GAAP). Ameriprise is not an insurer: its deals are
  // shown for reference, with no figure in the lead and none drawn on its chart.
  const amp = results.family === "amp";
  const exAoci = results.settings.equityBasis === "bookExAoci";
  const pbId = exAoci ? "priceToBookExAoci" : "priceToBook";
  const pbName = exAoci ? "P/B ex-AOCI" : "P/B";
  const pb = results.precedents[pbId];
  const pe = results.precedents.priceEarnings;
  const own = exAoci ? results.figures?.bookExAociPerShare : results.figures?.bookPerShare;
  const stating = deals.filter((deal) => typeof deal.multiples[pbId] === "number");
  const book = `book${exAoci ? " excluding AOCI" : ""}`;
  const title = amp
    ? `${deals.length} ${deals.length === 1 ? words.one : words.many} are shown for reference only: ${name} earns on fees, and no deal range is drawn on its chart`
    : pb
      ? `${dealsCounted(pb, line)}, paid a median ${multiple(pb.statistics.median, 2)} ${book}, which puts ${name} at ${perShare(pb.low)} to ${perShare(pb.high)} a share${pb.few ? " (indicative)" : ""}`
      : stating.length > 0 && own == null
        ? `${stating.length} ${stating.length === 1 ? words.one : words.many} state a ${pbName}, but ${name} has no book value per share${exAoci ? " excluding AOCI" : ""} to apply it to`
        : `None of the ${deals.length} ${words.many} states a ${pbName}: no range is drawn`;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={`What acquirers paid for ${line === "life" ? "life insurers" : "property and casualty insurers"}, as a financial adviser to each deal measured it in the target's merger filing, applied to this insurer's own book and earnings per share. An insurer is set only beside deals of its own line. A control premium is in every deal price: these are the values a buyer of the whole insurer has paid, not where its shares trade.${
          amp ? ` ${name} earns on fees, not on its book, and is not an insurer: these are life insurers' deals, the nearest line, shown here for reference but not drawn on its chart.` : ""
        }`}
        source="Source: the deal table below, applied to this insurer's latest book and earnings per share."
      >
        {implied.length > 0 ? (
          <div className="max-w-[48rem]">
            <Sheet id="insurer-precedents-implied" caption="Value implied by insurer deals" columns={IMPLIED_COLUMNS} rows={implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">No deal of its line states a multiple that can be applied to {name}&rsquo;s own figures.</p>
        )}
        {pb?.few && (
          <p className="mt-3 max-w-[78ch] text-ink-2">
            Only {dealsCounted(pb, line)}, state{pb.statistics.count === 1 ? "s" : ""} a {pbName}, fewer than {DEAL_MINIMUM}: the range is indicative, and drawn hatched on the Overview.
          </p>
        )}
        {pe && (
          <p className="mt-3 max-w-[78ch] text-ink-2">
            The deals&rsquo; P/E are mostly on forward operating or adjusted earnings per share, as the column &ldquo;Earnings on&rdquo; says for each, and are applied here to {name}&rsquo;s trailing GAAP earnings: not like for like. They understate the value of a growing book and overstate it where the last twelve months are a peak, so the P/E range is indicative, drawn hatched, and never leads.
          </p>
        )}
      </Exhibit>

      <Exhibit
        title={`${deals.length} ${deals.length === 1 ? words.one : words.many}, each read from its target's merger filing`}
        description="Every multiple is a financial adviser's, quoted in the target's merger filing: the target's adviser's, or where only the buyer's adviser states the deal's own multiple, the buyer's. A blank is a multiple the adviser does not state. Select a figure to see the adviser's words, or an acquirer for its full name; the letter after each target opens its filing."
        notes={notes}
        source="Source: merger proxies and registration statements on SEC EDGAR. Deal value in $ millions."
      >
        <Sheet compact startAtEnd id="insurer-precedents-deals" caption={`${words.many.charAt(0).toUpperCase()}${words.many.slice(1)}`} columns={DEAL_COLUMNS} rows={rows} />
        <p className="mt-3 max-w-[78ch] text-note text-ink-2">{leftOutLine(line)}</p>
      </Exhibit>
    </>
  );
}
