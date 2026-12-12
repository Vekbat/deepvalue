"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Fact } from "@/ai/memo";
import { memoSegments, type MemoSegment } from "@/ai/memoText";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { useKindWorkspace } from "@/components/workspace/KindProvider";
import { digestOf, evidenceKey, memoByline, specialistBrief, type SavedBrief } from "@/workspace/brief";
import type { KindHeadline, KindMemoFact } from "@/workspace/kinds/types";
import { longDate, perShare } from "@/workspace/format";

// Never show the last result during an input change, even for a single render.
// Offline or insecure contexts can always use local model interpretation.
export function useSavedBrief(record: SavedBrief | undefined, ticker: string, facts: Fact[]) {
  const key = record ? evidenceKey(ticker, facts) : "";
  const [verified, setVerified] = useState<{ key: string; digest: string } | null>(null);
  useEffect(() => {
    if (!key || !globalThis.crypto?.subtle) return;
    let active = true;
    void digestOf(key).then(digest => { if (active) setVerified({ key, digest }); }).catch(() => {});
    return () => { active = false; };
  }, [key]);
  return verified?.key === key && verified.digest === record?.digest ? record : undefined;
}

// Keep a figure, its scale and adjacent punctuation together on narrow screens.
export function renderMemoProse(segments: MemoSegment[], figure: (part: Extract<MemoSegment, { kind: "figure" }>, index: number) => ReactNode) {
  const output: ReactNode[] = [];
  let carried = 0;
  segments.forEach((part, i) => {
    if (part.kind === "text") {
      output.push(part.text.slice(carried).replace(/\b([A-Z]{1,3}) \/ ([A-Z]{1,6})\b/g, "$1\u00a0/\u00a0$2"));
      carried = 0;
      return;
    }
    const next = segments[i + 1];
    const tail = next?.kind === "text" ? next.text.match(/^(?: ?(?:thousand|million|billion|trillion|bn|mm|mn|tn|m|b|k)\b)?[.,;:)\]%]*/i)?.[0] ?? "" : "";
    carried = tail.length;
    output.push(<span key={i} className="whitespace-nowrap">{figure(part, i)}{tail}</span>);
  });
  return output;
}

function SpecialistProse({ text, id, facts }: { text: string; id: string; facts: KindMemoFact[] }) {
  const { company, quote } = useKindWorkspace();
  const { store } = useShell();
  const selected = useSelection(state => state.selected?.id);
  const segments = memoSegments(text, { company: company.identity.name, asOf: quote?.asOf ?? "", facts });
  return renderMemoProse(segments, (segment, index) => {
    const key = `memo/${id}/${index}`;
    const fact = segment.fact === null ? null : facts[segment.fact];
    if (!fact) return <s className="memo-unsupported figures" key={key}>{segment.text}</s>;
    const source = fact.source ?? { kind: "entry" as const, note: fact.value };
    return (
      <button
        key={key}
        type="button"
        className="cell cell-inline figures"
        data-cell-id={key}
        data-source={source.kind}
        aria-pressed={selected === key}
        aria-label={`${segment.text} · ${fact.label}. Show source.`}
        onClick={() => store.getState().select({ id: key, label: fact.label, period: fact.group, display: fact.value, source })}
      >
        {segment.text}
      </button>
    );
  });
}

export function SpecialistBrief({ facts, head }: { facts: KindMemoFact[]; head: KindHeadline }) {
  const { company, kind, quote, brief, settings, defaults } = useKindWorkspace();
  const original = JSON.stringify(settings) === JSON.stringify(defaults.settings);
  const saved = useSavedBrief(original ? brief : undefined, JSON.stringify([company.identity.ticker, quote?.price, quote?.asOf]), facts);
  const memo = saved?.memo ?? specialistBrief(kind, head, quote?.price ?? null, facts);
  const evidence = [...facts];
  if (quote) evidence.push({
    group: longDate(quote.asOf), label: "Share price", value: perShare(quote.price),
    source: { kind: "market", source: quote.source, asOf: quote.asOf },
  });
  const prose = (text: string, id: string) => <SpecialistProse text={text} id={id} facts={evidence} />;
  return (
    <article className="border-y border-rule py-4 leading-relaxed">
      <p className="text-note font-semibold text-claret">{memoByline(saved)}{quote && ` · Price on ${longDate(quote.asOf)}`}</p>
      <h3 className="mb-1 mt-2 font-semibold text-ink">{memo.headline}</h3>
      <p>{prose(memo.summary, "summary")}</p>
      {memo.sections.map((section, i) => (
        <section key={i} className="mt-4">
          <h4 className="font-semibold text-ink">{section.heading}</h4>
          {section.paragraphs.map((p, j) => <p key={j} className="mt-1">{prose(p, `section-${i}-${j}`)}</p>)}
        </section>
      ))}
      {memo.caveats.length > 0 && (
        <section className="mt-4 border-t border-rule pt-3 text-ink-2">
          <h4 className="font-semibold text-ink">Before relying on this</h4>
          {memo.caveats.map((c, i) => <p key={i}>{prose(c, `caveat-${i}`)}</p>)}
        </section>
      )}
    </article>
  );
}
