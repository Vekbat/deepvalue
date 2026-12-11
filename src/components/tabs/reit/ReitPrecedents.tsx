"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Sheet } from "@/components/ui/Sheet";
import { dealColumns, dealRows, dealTitle, precedentRangeRows, PRECEDENT_COLUMNS, PRECEDENT_TERMS } from "./precedentTables";
import { useReit } from "./useReit";

/** REIT deals: the cap rates and P/FFO advisers stated for whole-company takeovers, and what they make this REIT worth. */
export function ReitPrecedents() {
  const { company, results, previousResults, context } = useReit();
  const name = company.identity.name;
  const deals = useMemo(() => context.deals.filter((deal) => deal.kind === "reit"), [context.deals]);
  const ranges = useMemo(() => precedentRangeRows(results), [results]);
  const previousRanges = useMemo(() => (previousResults ? precedentRangeRows(previousResults) : null), [previousResults]);

  if (deals.length === 0) {
    return (
      <Exhibit lead title="No verified REIT deals are saved yet" source="Source: the library of REIT deals read from merger filings, empty so far.">
        <p className="max-w-[68ch] text-ink-2">
          A precedent here is a takeover of a whole REIT whose merger filing states the cap rate or the price to FFO the advisers used. None has been
          read and checked yet, so {name} is valued on its net asset value, its peers&apos; multiples and the FFO dividend discount, and the football
          field draws no deal bars.
        </p>
      </Exhibit>
    );
  }

  return (
    <>
      <Exhibit
        lead
        title={dealTitle(results, name, deals.length)}
        description={`Each deal multiple applied to this REIT: the deals' cap rates turned into NAV per share, and their P/FFO times FFO per share and unit. A multiple needs three deals with a figure. ${PRECEDENT_TERMS}`}
        source="Source: the merger filings named on each deal; the advisers' figures as stated."
      >
        <Sheet startAtEnd compact id="precedents-implied" caption="Value implied by the deals' multiples" columns={PRECEDENT_COLUMNS} rows={ranges} previousRows={previousRanges} />
      </Exhibit>
      <Exhibit
        title={`${deals.length} REIT ${deals.length === 1 ? "deal" : "deals"}, newest first`}
        description="Select an acquirer for its full name and the filing that names it."
        source="Source: the merger filings named on each deal (a proxy or S-4), as filed on SEC EDGAR.">
        <Sheet startAtEnd compact id="precedents-deals" caption="REIT deals" columns={dealColumns()} rows={dealRows(deals)} />
      </Exhibit>
    </>
  );
}
