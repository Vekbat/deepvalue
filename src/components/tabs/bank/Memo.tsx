"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Sheet } from "@/components/ui/Sheet";
import type { BankResults } from "@/workspace/kinds/bank";
import type { KindSpec } from "@/workspace/kinds/types";
import { percent, perShare } from "@/workspace/format";
import { MEMO_COLUMN, memoRows, withArticle } from "./tables";
import { useBank } from "./useBank";

/** The memo's facts for a bank, by group, each opening where it came from. */
export function BankMemo() {
  const { company, quote, results, spec } = useBank();
  const facts = useMemo(() => (spec as KindSpec<unknown, BankResults>).memoFacts(results, company, quote), [spec, results, company, quote]);
  const rows = useMemo(() => memoRows(facts), [facts]);
  const f = results.figures;
  const h = results.headline;
  const name = company.identity.name;
  const title =
    h.perShare !== null
      ? `${name}: ${perShare(h.perShare)} a share on ${h.method}${f?.rotce.returnOnBook !== null && f ? `, on ${withArticle(percent(f.rotce.returnOnBook))} ROTCE` : ""}${f?.cet1Ratio !== null && f ? ` and ${withArticle(percent(f.cet1Ratio))} CET1 ratio` : ""}`
      : `${name} cannot be valued on ${h.method}: the facts a memo would rest on are below`;
  const groups = [...new Set(facts.map((fact) => fact.group))];

  return (
    <Exhibit
      lead
      title={title}
      description={`The ${facts.length} facts a valuation note on ${name} rests on, in ${groups.length} groups: ${groups.join(", ").toLowerCase()}. Each figure opens where it came from; a setting opens the note on its starting value.`}
      source="Source: computed by this app from the bank's filings and the settings in each tab."
    >
      <div className="max-w-[60rem]">
        <Sheet id="bank-memo" caption="The facts a memo is written from" unit="Fact" columns={MEMO_COLUMN} rows={rows} />
      </div>
    </Exhibit>
  );
}
