"use client";

import { useMemo } from "react";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { SpecialistBrief } from "../SavedBrief";
import { Sheet } from "@/components/ui/Sheet";
import type { BankResults } from "@/workspace/kinds/bank";
import type { KindSpec } from "@/workspace/kinds/types";
import { MEMO_COLUMN, type MemoFactAt, memoRows, memoWords } from "./tables";
import { useBank } from "./useBank";

const WORDS_ID = "bank-memo-words";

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

/** The memo's facts for a bank: the figures in a table, the sentences in words beneath it, each opening where it came from. */
export function BankMemo() {
  const { company, quote, results, spec } = useBank();
  const facts = useMemo(() => (spec as KindSpec<unknown, BankResults>).memoFacts(results, company, quote), [spec, results, company, quote]);
  const rows = useMemo(() => memoRows(facts), [facts]);
  const words = useMemo(() => memoWords(facts), [facts]);
  const h = results.headline;
  return (
    <SpecialistBrief
      facts={facts} head={h}
      source="Source: computed by this app from the bank's filings and the settings in each tab."
    >
      {rows.length > 0 && (
        <div className="max-w-[60rem]">
          <Sheet id="bank-memo" caption="The figures a memo is written from" unit="Fact" columns={MEMO_COLUMN} rows={rows} />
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
  );
}
