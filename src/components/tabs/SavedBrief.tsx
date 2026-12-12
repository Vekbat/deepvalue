"use client";

import { useEffect, useState } from "react";
import type { Fact } from "@/ai/memo";
import { useKindWorkspace } from "@/components/workspace/KindProvider";
import { digestOf, evidenceKey, specialistBrief, type SavedBrief } from "@/workspace/brief";
import type { KindHeadline } from "@/workspace/kinds/types";
import { longDate } from "@/workspace/format";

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

export function SpecialistBrief({ facts, head }: { facts: Fact[]; head: KindHeadline }) {
  const { company, kind, quote, brief, settings, defaults } = useKindWorkspace();
  const original = JSON.stringify(settings) === JSON.stringify(defaults.settings);
  const saved = useSavedBrief(original ? brief : undefined, JSON.stringify([company.identity.ticker, quote?.price, quote?.asOf]), facts);
  const memo = saved?.memo ?? specialistBrief(kind, head, quote?.price ?? null, facts);
  return (
    <article className="border-y border-rule py-4 leading-relaxed">
      <p className="text-note font-semibold text-claret">{saved ? "Saved model brief" : "Model brief"}{quote && ` · Price on ${longDate(quote.asOf)}`}</p>
      <h3 className="mb-1 mt-2 font-semibold text-ink">{memo.headline}</h3>
      <p>{memo.summary}</p>
      {memo.sections.map(s => <p key={s.heading} className="mt-2">{s.paragraphs.join(" ")}</p>)}
    </article>
  );
}
