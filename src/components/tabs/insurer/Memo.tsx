"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Sheet } from "@/components/ui/Sheet";
import type { InsurerResults } from "@/workspace/kinds/insurer";
import type { KindSpec } from "@/workspace/kinds/types";
import { percent, perShare } from "@/workspace/format";
import { BASIS_WORDS, latestReturn, withArticle } from "./cells";
import { CHECK_COLUMN, checkRows, MEMO_COLUMN, memoRows } from "./tables";
import { useInsurer } from "./useInsurer";

/** The memo's facts for an insurer, by group, each opening where it came from; then the checks on the value. */
export function InsurerMemo() {
  const { company, quote, results, spec } = useInsurer();
  const typed = spec as KindSpec<unknown, InsurerResults>;
  const facts = useMemo(() => typed.memoFacts(results, company, quote), [typed, results, company, quote]);
  const rows = useMemo(() => memoRows(facts), [facts]);
  const checks = useMemo(() => typed.outputChecks(results, quote), [typed, results, quote]);
  const checked = useMemo(() => checkRows(checks), [checks]);
  const h = results.headline;
  const name = company.identity.name;
  const ret = latestReturn(results);
  const year = results.underwriting.latest;
  const roe = BASIS_WORDS[results.settings.equityBasis].roe;
  const title =
    h.perShare !== null
      ? `${name}: ${perShare(h.perShare)} a share on ${h.method}${ret !== null ? `, on ${withArticle(percent(ret))} ${roe}` : ""}${results.underwriting.combinedRatioApplies && year?.combinedRatio != null ? ` and ${withArticle(percent(year.combinedRatio))} whole-company combined ratio (derived)` : ""}`
      : `${name} cannot be valued on ${h.method}: the facts a memo would rest on are below`;
  const groups = [...new Set(facts.map((fact) => fact.group))];
  const failed = checks.filter((check) => !check.ok).length;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={`The ${facts.length} facts a valuation note on ${name} rests on, in ${groups.length} groups: ${groups.join(", ").toLowerCase()}. Each figure opens where it came from; a setting opens the note on its starting value.`}
        source="Source: computed by this app from the insurer's filings and the settings in each tab."
      >
        <div className="max-w-[60rem]">
          <Sheet id="insurer-memo" caption="The facts a memo is written from" unit="Fact" columns={MEMO_COLUMN} rows={rows} />
        </div>
      </Exhibit>
      <Exhibit
        title={failed === 0 ? `All ${checks.length} checks on the value pass` : `${failed} of ${checks.length} checks on the value ${failed === 1 ? "is" : "are"} for review`}
        description="The checks on the value and the figures it rests on. Select a result to read what the check found."
        source="Source: the output checks the app runs on every valuation."
      >
        <div className="max-w-[44rem]">
          <Sheet compact id="insurer-memo-checks" caption="Output checks" columns={CHECK_COLUMN} rows={checked} />
        </div>
      </Exhibit>
    </>
  );
}
