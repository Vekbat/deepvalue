"use client";

import { useMemo } from "react";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { perShare, priceAttribution } from "@/workspace/format";
import { MEMO_COLUMNS, memoRows, memoWords, type MemoWording } from "./overviewTables";
import { useReit } from "./useReit";

const WORDS_ID = "memo-words";

/** A fact given in a sentence: set left as words, and a control that opens where it came from, as a figure in prose does. */
function Wording({ fact }: { fact: MemoWording }) {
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

/** The memo's facts: the figures by group in a table, the facts given in words beneath it, and the checks on the results. */
export function ReitMemo() {
  const { company, quote, results, spec } = useReit();
  const name = company.identity.name;
  // The method is said in the title, not set again among the facts.
  const facts = useMemo(() => spec.memoFacts(results, company, quote).filter((fact) => fact.label !== "Method"), [spec, results, company, quote]);
  const multiples = results.valuation.multiples;
  const groups = useMemo(() => memoRows(facts, multiples), [facts, multiples]);
  const rows: SheetRow[] = useMemo(() => groups.flatMap((group) => [{ key: `band-${group.group}`, label: group.group }, ...group.rows]), [groups]);
  const words = useMemo(() => memoWords(facts), [facts]);
  const checks = spec.outputChecks(results, quote);
  const head = results.headline;

  return (
    <>
      <Exhibit
        lead
        title={head.perShare !== null ? `${name}: ${head.method.toLowerCase()}, ${perShare(head.perShare)} a share${head.low != null && head.high != null ? ` (${perShare(head.low)} to ${perShare(head.high)})` : ""}` : `${name}: no value per share on the figures filed`}
        description={`The ${facts.length} facts a memo on ${name} would rest on, by group, as the model gives them on the settings in use: figures in the table, facts given in words beneath it. Each opens where it came from.${head.fellBack ? ` ${head.fellBack}` : ""}`}
        source={`Source: model output on the settings in use; each figure opens its filing or its formula.${quote ? ` ${priceAttribution(quote)}` : ""}`}
      >
        <div className="mb-4 max-w-[68ch]">
          <Notice>Claude does not write a memo for a REIT in this version of the app, so nothing here is sent to it. These are the facts a memo would be written from.</Notice>
        </div>
        {rows.length > 0 && (
          <div className="max-w-[44rem]">
            <Sheet id="memo-facts" caption="The figures a memo is written from" unit="Fact" columns={MEMO_COLUMNS} rows={rows} />
          </div>
        )}
        {words.length > 0 && (
          <div className="mt-5 max-w-[78ch]">
            <h3 className="mb-1 font-semibold text-ink">Given in words</h3>
            <dl className="text-table">
              {words.map((fact) => (
                <div key={fact.key} className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)] gap-x-6 border-b border-rule py-1 max-[47.5rem]:grid-cols-1">
                  <dt className="text-ink-2">{fact.label}</dt>
                  <dd className="text-ink [overflow-wrap:anywhere]">
                    <Wording fact={fact} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        )}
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
