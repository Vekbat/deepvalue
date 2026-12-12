"use client";

import { useMemo } from "react";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { Exhibit } from "@/components/ui/Exhibit";
import { SpecialistBrief } from "../SavedBrief";
import { Sheet } from "@/components/ui/Sheet";
import type { PartsResults } from "@/workspace/kinds/parts";
import type { KindSpec } from "@/workspace/kinds/types";
import { listed, unvaluedParts } from "./cells";
import { CHECK_COLUMN, checkRows, MEMO_COLUMN, type MemoFactAt, memoRows, memoWords } from "./tables";
import { useParts } from "./useParts";

const WORDS_ID = "parts-memo-words";

/** A fact given in a sentence: set left as words, and a control that opens where it came from, as a figure in prose does. */
function Wording({ fact }: { fact: MemoFactAt }) {
  const { store } = useShell();
  const id = `${WORDS_ID}/${fact.key}/value`;
  const selected = useSelection((state) => state.selected?.id === id);
  return (
    <button
      type="button"
      className="cell cell-inline text-left"
      data-cell-id={id}
      data-source={fact.source.kind}
      aria-pressed={selected}
      onClick={() => store.getState().select({ id, label: fact.label, period: fact.group, display: fact.value, source: fact.source })}
    >
      {fact.value}
    </button>
  );
}

/** The memo's facts for a sum of the parts, by group, each opening where it came from; then the checks on the value. */
export function PartsMemo() {
  const { company, quote, results, spec } = useParts();
  const typed = spec as KindSpec<unknown, PartsResults>;
  const facts = useMemo(() => typed.memoFacts(results, company, quote), [typed, results, company, quote]);
  const rows = useMemo(() => memoRows(facts), [facts]);
  const words = useMemo(() => memoWords(facts), [facts]);
  const checks = useMemo(() => typed.outputChecks(results, quote), [typed, results, quote]);
  const checked = useMemo(() => checkRows(checks), [checks]);
  const h = results.headline;
  const unvalued = unvaluedParts(results);
  const failed = checks.filter((check) => !check.ok).length;

  return (
    <>
      <SpecialistBrief
        facts={facts} head={h} warning={unvalued.length ? "Unvalued components include " + listed(unvalued.map(p => p.label)) + "." : null}
        source="Source: computed by this app from the company's filings, the peers' saved figures and the settings in each tab."
      >
        {rows.length > 0 && (
          <div className="max-w-[60rem]">
            <Sheet id="parts-memo" caption="The figures a memo is written from" unit="Fact" columns={MEMO_COLUMN} rows={rows} />
          </div>
        )}
        {words.length > 0 && (
          <div className="mt-5 max-w-[78ch]">
            <h3 className="mb-1 font-semibold text-ink">Model notes</h3>
            <dl className="text-table">
              {words.map((fact) => (
                <div key={fact.key} className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)] gap-x-6 border-b border-rule py-1 max-[47.5rem]:grid-cols-1">
                  <dt className="text-ink-2">{fact.label}</dt>
                  <dd className="text-ink">
                    <Wording fact={fact} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
      </SpecialistBrief>
      <details className="border-t border-rule" open={failed === 0 ? undefined : true}>
        <summary className="min-h-11 cursor-pointer py-3 font-semibold text-ink-2">
          {failed === 0 ? "Model checks" : "Model checks requiring review"}
        </summary>
        <Exhibit
          title={failed === 0 ? `All ${checks.length} checks on the value pass` : `${failed} of ${checks.length} checks on the value ${failed === 1 ? "is" : "are"} for review`}
          description="The checks on the value and the figures it rests on. Select a result to read what the check found."
          source="Source: the output checks the app runs on every valuation."
        >
          <div className="max-w-[44rem]">
            <Sheet compact id="parts-memo-checks" caption="Output checks" columns={CHECK_COLUMN} rows={checked} />
          </div>
        </Exhibit>
      </details>
    </>
  );
}
