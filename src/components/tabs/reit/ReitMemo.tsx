"use client";

import { useMemo } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { perShare, priceAttribution } from "@/workspace/format";
import { MEMO_COLUMNS, memoRows } from "./overviewTables";
import { useReit } from "./useReit";

/** The memo's facts: the spec's figures by group, each opening its source, and the checks on the results. */
export function ReitMemo() {
  const { company, quote, results, spec } = useReit();
  const name = company.identity.name;
  const facts = useMemo(() => spec.memoFacts(results, company, quote), [spec, results, company, quote]);
  // The method is said in the title and description, not set in the table as a sentence.
  const groups = useMemo(() => memoRows(facts.filter((fact) => fact.label !== "Method")), [facts]);
  const rows: SheetRow[] = useMemo(() => groups.flatMap((group) => [{ key: `band-${group.group}`, label: group.group }, ...group.rows]), [groups]);
  const checks = spec.outputChecks(results, quote);
  const head = results.headline;

  return (
    <>
      <Exhibit
        lead
        title={head.perShare !== null ? `${name}: ${head.method.toLowerCase()}, ${perShare(head.perShare)} a share${head.low != null && head.high != null ? ` (${perShare(head.low)} to ${perShare(head.high)})` : ""}` : `${name}: no value per share on the figures filed`}
        description={`The figures a memo on ${name} would rest on, by group, as the model gives them on the settings in use.${head.fellBack ? ` ${head.fellBack}` : ""}`}
        source={`Source: model output on the settings in use; each figure opens its filing or its formula.${quote ? ` ${priceAttribution(quote)}` : ""}`}
      >
        <div className="max-w-[44rem]">
          <Sheet id="memo-facts" caption="Memo facts" columns={MEMO_COLUMNS} rows={rows} />
        </div>
      </Exhibit>
      <Exhibit
        title={checks.every((check) => check.ok) ? "Every check on the results passes" : `${checks.filter((check) => !check.ok).length} of ${checks.length} checks on the results need a look`}
        source="Source: the checks the app runs on every REIT's results: value against the price, the implied cap rate, and FFO against AFFO."
      >
        <ul className="max-w-[78ch] space-y-2">
          {checks.map((check) => (
            <li key={check.id}>
              <Notice tone={check.ok ? "info" : "warning"}>
                <span className="font-semibold">{check.ok ? "Passes." : "Check."}</span> {check.message}
              </Notice>
            </li>
          ))}
        </ul>
      </Exhibit>
    </>
  );
}
