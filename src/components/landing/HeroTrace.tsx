"use client";

import { ArrowUpRight } from "lucide-react";
import { useWorkspace } from "@/components/workspace/WorkspaceProvider";
import { figureSource } from "@/workspace/tables/statements";

const MILLION = 1_000_000;
const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const onDate = (iso: string): string => dateFormat.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
const millions = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/**
 * The lead claim, shown rather than said: one figure from the open company's latest annual report, set large, with
 * the filing, tag and period it was read from printed beneath it like a footnote, and a link to the filing itself.
 */
export function HeroTrace() {
  const { company } = useWorkspace();
  const year = company.annual.incomeStatements.at(-1);
  const revenue = year?.revenue ?? null;
  if (!year || !revenue) return null;
  const source = figureSource(company, revenue, "");
  if (source.kind !== "reported") return null;
  const name = company.identity.name;

  return (
    <figure className="landing-trace" aria-labelledby="trace-caption">
      <p className="landing-kicker">Every figure carries its source</p>
      <p className="mt-4 text-ink-2">
        {name}, revenue, FY{year.fiscalYear}
      </p>
      <p className="mt-1 text-[clamp(2.25rem,1.6rem+2.4vw,3.5rem)] leading-none font-semibold tracking-[-0.04em] text-sourced tabular-nums">
        ${millions.format(revenue.value / MILLION)}
        <span className="ml-1.5 text-[0.4em] font-medium tracking-normal text-ink-2">million</span>
      </p>
      <span aria-hidden className="landing-trace-rule" />
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-ink-2">
        <dt className="text-ink-3">Read from</dt>
        <dd>
          {source.form} filed {onDate(source.filed)}
        </dd>
        <dt className="text-ink-3">Tag</dt>
        <dd className="font-semibold break-all text-ink">{source.tag}</dd>
        <dt className="text-ink-3">Period</dt>
        <dd className="tabular-nums">
          {source.start ? `${onDate(source.start)} to ` : ""}
          {onDate(source.end)}
        </dd>
        <dt className="text-ink-3">Accession</dt>
        <dd className="break-all tabular-nums">{source.accession}</dd>
      </dl>
      <figcaption id="trace-caption" className="mt-4">
        <a href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-claret hover:underline">
          Open the filing on SEC EDGAR
          <ArrowUpRight aria-hidden size={15} strokeWidth={2} />
        </a>
      </figcaption>
      <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-rule pt-3 text-note text-ink-2">
        <li>
          <span className="font-semibold text-sourced">1,234</span> read from a filing
        </li>
        <li>
          <span className="italic">1,234</span> derived from filed figures
        </li>
        <li>
          <span className="font-semibold text-input underline decoration-dotted underline-offset-2">1,234</span> an assumption you change
        </li>
        <li>
          <span className="font-semibold text-ink">1,234</span> computed by a model
        </li>
      </ul>
    </figure>
  );
}
