"use client";

import Link from "next/link";
import { useState } from "react";
import { perShare } from "@/workspace/format";
import { CompanyMark } from "./Mark";
import type { WallCompany } from "./featuredData";

/** Where a value sits on a cell's own scale, which runs from the lowest to the highest of its figures. */
const scale = (company: WallCompany) => {
  const values = [company.price, company.yearLow, company.yearHigh, ...(company.dcf ? [company.dcf.downside, company.dcf.upside] : [])];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = high - low || 1;
  return (value: number): number => ((value - low) / span) * 100;
};

const dateFormat = new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const onDate = (iso: string): string => dateFormat.format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));

/** In words, what a cell's gauge draws: read out above the wall, and the link's name for assistive technology. */
const readout = (company: WallCompany): string =>
  [
    `${company.name}: ${perShare(company.price)} a share on ${onDate(company.asOf)}`,
    `52-week range ${perShare(company.yearLow)} to ${perShare(company.yearHigh)}`,
    company.dcf ? `DCF ${perShare(company.dcf.downside)} to ${perShare(company.dcf.upside)}, base case ${perShare(company.dcf.base)}` : "no DCF range",
    company.note === "different lens" ? "valued on a different lens" : company.note === "under review" ? "figures under review" : null,
  ]
    .filter(Boolean)
    .join(" · ");

/** A cell's gauge: the 52-week range as a hairline, the DCF's downside to upside as a bar, the price as a tick. */
function Gauge({ company }: { company: WallCompany }) {
  const at = scale(company);
  return (
    <span aria-hidden className="relative mt-auto block h-4">
      <span className="absolute top-1/2 h-px bg-chart-context" style={{ left: `${at(company.yearLow)}%`, width: `${at(company.yearHigh) - at(company.yearLow)}%` }} />
      {company.dcf && (
        <span
          className="landing-gauge-bar absolute top-1/2 h-1.5 -translate-y-1/2 rounded-[1px] bg-chart-range"
          style={{ left: `${at(company.dcf.downside)}%`, width: `${Math.max(at(company.dcf.upside) - at(company.dcf.downside), 0.8)}%` }}
        />
      )}
      <span className="absolute top-0 bottom-0 w-[1.5px] -translate-x-1/2 bg-ink" style={{ left: `${at(company.price)}%` }} />
    </span>
  );
}

/** The featured companies, each a link to its valuation, with one line above reading out the cell in view. */
export function Wall({ companies }: { companies: WallCompany[] }) {
  const [shown, setShown] = useState<WallCompany | null>(null);
  return (
    <>
      <p aria-hidden className="landing-readout">
        {shown ? readout(shown) : "Point at a company to read its range; select it to open its valuation."}
      </p>
      <ul className="landing-wall" onMouseLeave={() => setShown(null)}>
        {companies.map((company) => (
          <li key={company.ticker}>
            <Link
              href={`/company/${company.ticker}`}
              aria-label={readout(company)}
              onMouseEnter={() => setShown(company)}
              onFocus={() => setShown(company)}
              onBlur={() => setShown(null)}
              className="landing-cell"
            >
              <span className="flex items-start justify-between gap-3">
                <span className="flex h-7 min-w-0 items-center">
                  <CompanyMark ticker={company.ticker} name={company.name} className="h-7" />
                </span>
                <span className="flex items-center gap-1 text-note font-semibold tracking-wide text-ink-2">
                  {company.ticker}
                  {company.note === "different lens" && <span className="size-1.5 rotate-45 bg-claret" />}
                  {company.note === "under review" && <span className="size-1.5 rounded-full border border-claret" />}
                </span>
              </span>
              <Gauge company={company} />
              {/* Where nothing can be pointed at, the two figures that matter are printed in the cell. */}
              <span aria-hidden className="landing-cell-figures">
                {perShare(company.price)}
                {company.dcf ? ` · DCF ${perShare(company.dcf.base)}` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-note text-ink-3">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-px w-5 bg-chart-context" /> 52-week range
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-1.5 w-5 rounded-[1px] bg-chart-range" /> DCF, downside to upside
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="h-3 w-[1.5px] bg-ink" /> Saved share price
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-1.5 rotate-45 bg-claret" /> Valued on a different lens
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="size-1.5 rounded-full border border-claret" /> Figures under review
        </span>
      </p>
    </>
  );
}
