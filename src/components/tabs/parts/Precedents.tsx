"use client";

import { ExternalLink } from "lucide-react";
import { useMemo, type MouseEvent, type ReactNode } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import type { ExhibitNote } from "@/workspace/caveats";
import { longDate } from "@/workspace/format";
import { DEAL_COLUMNS, dealRows, partsDeals } from "./tables";
import { useParts } from "./useParts";

/** Reference marks a to z, then aa, ab and on, as the operating deal table's. */
const noteMark = (index: number): string => {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  return index < 26 ? letters[index]! : noteMark(Math.floor(index / 26) - 1) + letters[index % 26]!;
};

/**
 * A link to another view of the workspace: the address carries the view, and the workspace's own history listener
 * (popstate) moves to it, as the rail does; without script the link loads the page at that view.
 */
function ViewLink({ view, children }: { view: string; children: ReactNode }) {
  const open = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    const url = new URL(window.location.href);
    url.searchParams.set("view", view);
    window.history.pushState(null, "", url);
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.scrollTo({ top: 0 });
  };
  return (
    <a href={`?view=${view}`} onClick={open} className="text-claret underline hover:no-underline">
      {children}
    </a>
  );
}

/** Manager deals, each opening its merger filing; an honest empty state until verified ones are saved. */
export function PartsPrecedents() {
  const { company, results, context } = useParts();
  const name = company.identity.name;
  const deals = useMemo(() => partsDeals(context.deals, results.family), [context.deals, results.family]);
  const kindWords = results.family === "altManager" ? "asset manager" : "conglomerate";
  const { rows, notes } = useMemo(() => {
    const byId = new Map(deals.map((deal) => [deal.id, deal]));
    const marks: ExhibitNote[] = [];
    const marked: SheetRow[] = dealRows(deals, results.family).map((row, i) => {
      const deal = byId.get(row.key)!;
      const mark = noteMark(i);
      marks.push({
        mark,
        text: (
          <>
            {deal.target}: {deal.filing.form}, filed {longDate(deal.filing.filed)}.{deal.note ? ` ${deal.note}` : ""}{" "}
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
  }, [deals, results.family]);

  if (deals.length === 0) {
    return (
      <Exhibit
        lead
        title={`No verified ${kindWords} deals are saved yet, so no deal range is drawn for ${name}`}
        description={
          results.family === "altManager"
            ? "Manager deals (enterprise value as a share of assets under management, or a multiple of fee-related earnings or EBITDA) are read only from merger filings on SEC EDGAR, each figure in the target's financial adviser's own words. None has been verified and saved yet."
            : "No deal fits a conglomerate of this kind: its value is a mix of insurers, a railroad, utilities and manufacturers, each priced on its own terms, and no merger filing states a multiple for a mix like it."
        }
        source="Source: the parts deal library, read from merger proxies and registration statements on SEC EDGAR."
      >
        <div className="max-w-[78ch]">
          <Notice>
            The headline and the football field on the Overview do not use deals for {name}: they rest on the <ViewLink view="dcf">sum of the parts</ViewLink>
            {results.family === "altManager" ? ", the other managers\u2019 trading multiples and the fee business LBO" : " alone"}. A control premium is in every deal price{results.family === "altManager" ? "; when verified deals are saved, they will be listed here with the filing each figure is read from" : ""}.
          </Notice>
        </div>
      </Exhibit>
    );
  }

  return (
    <Exhibit
      lead
      title={deals.length === 1 ? `1 ${kindWords} deal, read from its target's merger filing` : `${deals.length} ${kindWords} deals, each read from its target's merger filing`}
      description="Every figure is the target's financial adviser's, quoted in the filing. Select a figure to see the adviser's words; the letter after each target opens its filing. The deals are shown for reference: the sum of the parts does not use them."
      notes={notes}
      source="Source: merger proxies and registration statements on SEC EDGAR. Deal value in $ millions."
    >
      <Sheet compact id="parts-precedents-deals" caption="Manager deals" columns={DEAL_COLUMNS} rows={rows} />
    </Exhibit>
  );
}
