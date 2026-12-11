"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Sheet } from "@/components/ui/Sheet";
import type { PartsResults } from "@/workspace/kinds/parts";
import type { KindSpec } from "@/workspace/kinds/types";
import { perShare } from "@/workspace/format";
import { listed, unvaluedParts } from "./cells";
import { CHECK_COLUMN, checkRows, MEMO_COLUMN, memoRows } from "./tables";
import { useParts } from "./useParts";

/** The memo's facts for a sum of the parts, by group, each opening where it came from; then the checks on the value. */
export function PartsMemo() {
  const { company, quote, results, spec } = useParts();
  const typed = spec as KindSpec<unknown, PartsResults>;
  const facts = useMemo(() => typed.memoFacts(results, company, quote), [typed, results, company, quote]);
  const rows = useMemo(() => memoRows(facts), [facts]);
  const checks = useMemo(() => typed.outputChecks(results, quote), [typed, results, quote]);
  const checked = useMemo(() => checkRows(checks), [checks]);
  const h = results.headline;
  const name = company.identity.name;
  const valued = results.valuation.parts.filter((p) => p.included && p.value !== null).length;
  const unvalued = unvaluedParts(results);
  const title =
    h.perShare !== null
      ? `${name}: ${perShare(h.perShare)} a share as the sum of ${valued} parts${unvalued.length ? `, before ${listed(unvalued.map((p) => p.label))}, which ${unvalued.length === 1 ? "is" : "are"} not valued` : ""}`
      : `${name} cannot be valued as the sum of its parts: the facts a memo would rest on are below`;
  const groups = [...new Set(facts.map((fact) => fact.group))];
  const failed = checks.filter((check) => !check.ok).length;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={`The ${facts.length} facts a valuation note on ${name} rests on, in ${groups.length} groups: ${groups.join(", ").toLowerCase()}. Each figure opens where it came from; a setting opens the note on its starting value.`}
        source="Source: computed by this app from the company's filings, the peers' saved figures and the settings in each tab."
      >
        <div className="max-w-[60rem]">
          <Sheet id="parts-memo" caption="The facts a memo is written from" unit="Fact" columns={MEMO_COLUMN} rows={rows} />
        </div>
      </Exhibit>
      <Exhibit
        title={failed === 0 ? `All ${checks.length} checks on the value pass` : `${failed} of ${checks.length} checks on the value ${failed === 1 ? "is" : "are"} for review`}
        description="The checks on the value and the figures it rests on. Select a result to read what the check found."
        source="Source: the output checks the app runs on every valuation."
      >
        <div className="max-w-[44rem]">
          <Sheet compact id="parts-memo-checks" caption="Output checks" columns={CHECK_COLUMN} rows={checked} />
        </div>
      </Exhibit>
    </>
  );
}
