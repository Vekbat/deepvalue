"use client";

import { ArrowUpRight } from "lucide-react";
import type { ReactNode } from "react";
import { MemoArticle, memoAmount, renderMemoProse } from "./MemoArticle";
import { memoSegments, memoText } from "@/ai/memoText";
import { Exhibit } from "@/components/ui/Exhibit";
import { MemoEvidence } from "./MemoEvidence";
import { useSelection, useShell } from "@/components/shell/ShellContext";
import { useKindWorkspace } from "@/components/workspace/KindProvider";
import { matchingMemo, memoByline, specialistBrief, specialistEvidence, unsupportedDates, validBriefQuote } from "@/workspace/brief";
import type { KindHeadline, KindMemoFact } from "@/workspace/kinds/types";
import { longDate, perShare } from "@/workspace/format";
import { DatedMemoLink, DatedMemoSection, MemoRefreshNotice, verifiedDated } from "./DatedMemo";

export function ResearchLink({ ticker, asOf, compact }: { ticker: string; asOf?: string; compact?: boolean }) {
  if (compact && asOf) return (
    <a className="inline-flex min-h-11 items-center gap-1 text-table font-semibold text-ink-2 underline underline-offset-2 hover:no-underline"
      href={`/research/${encodeURIComponent(ticker)}`} aria-label={`${longDate(asOf).split(",")[0]} archive · Open research from ${longDate(asOf)}`}>
      {longDate(asOf).split(",")[0]} archive <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  );
  return asOf ? (
    <a className="inline-flex min-h-11 items-center font-semibold text-claret underline underline-offset-2 hover:no-underline" href={`/research/${encodeURIComponent(ticker)}`}>
      Reviewed research · {longDate(asOf)}
    </a>
  ) : null;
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
        aria-label={`${memoAmount(segments, index)}: ${fact.label}. Show source.`}
        onClick={() => store.getState().select({ id: key, label: fact.label, period: fact.group, display: fact.value, source })}
      >
        {segment.text}
      </button>
    );
  });
}

export function SpecialistBrief({ facts, head, children, source, warning }: {
  facts: KindMemoFact[]; head: KindHeadline; children: ReactNode; source: ReactNode; warning?: string | null;
}) {
  const { company, kind, quote, reviewedAsOf, savedMemo, datedMemo, memoRefresh, settings, defaults, filingHold } = useKindWorkspace();
  // Written from the same evidence as the saved brief (scripts/briefs.ts): a held issuer's is the hold.
  const local = specialistBrief(kind, head, quote?.price ?? null, specialistEvidence(facts, filingHold), Boolean(filingHold));
  // A held issuer's model evidence values it on current inputs: none of it is shown while the hold stands. The brief
  // states no figure, and the filing notice above it gives the value last published.
  const evidence = filingHold ? [] : [...facts];
  const invalidQuote = quote && !validBriefQuote(company.identity.ticker, quote);
  if (quote && !invalidQuote && !filingHold) evidence.push({
    group: longDate(quote.asOf), label: "Share price", value: perShare(quote.price),
    source: { kind: "market", source: quote.source, asOf: quote.asOf },
  });
  const request = { company: company.identity.name, asOf: quote?.asOf ?? "", facts: evidence };
  const verified = (text: string) => !memoSegments(text, request).some(s => s.kind === "figure" && s.fact === null) && !unsupportedDates(text, request).length;
  // The reviewed memo stands only on the saved settings and exactly the evidence it was written from.
  const original = JSON.stringify(settings) === JSON.stringify(defaults.settings);
  // A held issuer's reviewed memo described a valuation that is no longer published.
  const candidate = original && quote && !invalidQuote && !filingHold
    ? matchingMemo(savedMemo, JSON.stringify([company.identity.ticker, quote.price, quote.asOf]), facts) : undefined;
  const saved = candidate && verified(memoText(candidate.memo)) ? candidate : undefined;
  const memo = saved?.memo ?? local;
  const prose = (text: string, id: string) => <SpecialistProse text={text} id={id} facts={evidence} />;
  const segments = memoSegments(memoText(memo), request);
  const invalid = !verified(memoText(memo));
  // Once the evidence has moved on: the reviewed memo as dated research beneath the live brief, read from its own
  // stored evidence whatever the settings on screen, or why it was withdrawn. Never for a held issuer.
  const dated = filingHold ? undefined : verifiedDated(datedMemo, company.identity.cik);
  const refresh = filingHold ? undefined : memoRefresh;
  const research = <><ResearchLink ticker={company.identity.ticker} asOf={reviewedAsOf} compact={Boolean(dated)} /><DatedMemoLink dated={dated} /></>;
  const datedSection = dated ? <DatedMemoSection dated={dated} /> : null;
  if (invalidQuote || invalid) return (
    <>
      <Exhibit lead title="Current model brief unavailable" actions={research} source={source}>
        <p role="alert">A claim could not be verified against the model evidence.</p>
      </Exhibit>
      {datedSection}
    </>
  );
  return (
    <>
      <Exhibit lead title={prose(memo.headline, "title")} actions={research} source={source}>
        <p className="mb-3 font-semibold text-claret">{saved ? memoByline(saved) : "Current model brief"}{quote && " · Price on " + longDate(quote.asOf)}</p>
        {warning && !filingHold && <p className="mb-3 text-ink-2">{warning}</p>}
        <MemoRefreshNotice refresh={refresh} />
        <MemoArticle memo={memo} prose={prose} />
        {!filingHold && <MemoEvidence segments={segments} facts={evidence}>{children}</MemoEvidence>}
      </Exhibit>
      {datedSection}
    </>
  );
}
