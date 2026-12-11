"use client";

import { useMemo } from "react";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice } from "@/components/ui/Notice";
import { Sheet } from "@/components/ui/Sheet";
import type { InsurerResults } from "@/workspace/kinds/insurer";
import type { KindSpec } from "@/workspace/kinds/types";
import { percent, perShare } from "@/workspace/format";
import { BASIS_WORDS, latestReturn, withArticle } from "./cells";
import { CHECK_COLUMN, checkRows, MEMO_COLUMN, type MemoFactAt, memoRows, memoWords } from "./tables";
import { useInsurer } from "./useInsurer";

const WORDS_ID = "insurer-memo-words";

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

/** The memo's facts for an insurer, by group, each opening where it came from; then the checks on the value. */
export function InsurerMemo() {
  const { company, quote, results, spec } = useInsurer();
  const typed = spec as KindSpec<unknown, InsurerResults>;
  const facts = useMemo(() => typed.memoFacts(results, company, quote), [typed, results, company, quote]);
  const rows = useMemo(() => memoRows(facts), [facts]);
  const words = useMemo(() => memoWords(facts), [facts]);
  const checks = useMemo(() => typed.outputChecks(results, quote), [typed, results, quote]);
  const checked = useMemo(() => checkRows(checks), [checks]);
  const h = results.headline;
  const name = company.identity.name;
  const ret = latestReturn(results);
  const year = results.underwriting.latest;
  const roe = BASIS_WORDS[results.settings.equityBasis].plainRoe;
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
        description={`The ${facts.length} facts a valuation note on ${name} rests on, in ${groups.length} groups: ${groups.join(", ").toLowerCase()}. Each opens where it came from; a setting opens the note on its starting value.`}
        source="Source: computed by this app from the insurer's filings and the settings in each tab."
      >
        <div className="mb-4 max-w-[68ch]">
          <Notice>Claude does not write a memo for an insurer in this version of the app, so nothing here is sent to it. These are the facts a memo would be written from.</Notice>
        </div>
        {rows.length > 0 && (
          <div className="max-w-[60rem]">
            <Sheet id="insurer-memo" caption="The figures a memo is written from" unit="Fact" columns={MEMO_COLUMN} rows={rows} />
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
