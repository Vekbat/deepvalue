import { useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import type { ScreenRow } from "@/components/landing/screen";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import type { ResearchPlan } from "@/ai/researchPlan";
import type { Research } from "./data";
import { LINES, observations, yearGrowth } from "./researchData";
import { outcomes } from "./outcomes";
import { download } from "./download";

const show = (n: number | null, digits = 1, suffix = "") => {
  if (n === null) return "—";
  const magnitude =
    Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + suffix;
  return n < 0 ? "(" + magnitude + ")" : magnitude;
};
const pct = (n: number | null) => (n === null ? "—" : show(100 * n, 1, "%"));
type Company = ScreenRow & { detail: Research };
export type Study = { companies: Company[]; plan: ResearchPlan; key: string; date: string | null };

function FiscalReview({ study }: { study: Study }) {
  const [picked, select] = useState(0);
  const [all, toggle] = useState(false);
  const [failed, fail] = useState(false);
  const annual = study.plan.frequency === "annual";
  const observationsByTicker = study.companies.map(({ detail }) => {
    const points = observations(detail, annual ? detail.history : detail.quarters);
    return points
      .map((point, i) => {
        const prior = points[i - (annual ? 1 : 4)];
        const growth = yearGrowth(point, prior);
        const change = prior?.ocfBasis && point.ocfBasis && prior.ocfBasis !== point.ocfBasis;
        return { ...point, prior, growth, change };
      })
      .reverse();
  });
  const results = observationsByTicker.flatMap((points) => (all ? points : points.slice(0, 1)));
  const point = results[picked] ?? results[0];
  if (!point) return <p>No saved figures for the requested periods.</p>;

  async function save() {
    fail(false);
    try {
      await download(
        "Research",
        [
          [
            "Ticker",
            "Period end",
            "Currency",
            "Revenue m",
            "Growth YoY",
            "EBITDA m",
            "EBITDA margin",
            "FCF m",
            "LTM EV / EBITDA",
            "LTM period",
            "Price source",
            "Review",
          ],
          ...observationsByTicker.flatMap((points, index) =>
            points.map((p, i) => {
              const company = study.companies[index]!;
              return [
                p.ticker,
                p.date,
                p.currency,
                p.revenue,
                p.growth,
                p.ebitda,
                p.margin,
                p.cashFlow,
                i === 0 ? company.evEbitda : null,
                i === 0 ? company.detail.period : null,
                i === 0 ? company.detail.priceSource : null,
                company.state === "review" ? (company.valuation?.review ?? company.note ?? "Review") : null,
              ];
            }),
          ),
        ],
        [
          "Saved " + study.plan.frequency + " statements · " + study.key + " · Actuals before model adjustments",
          "Growth = revenue / prior-year revenue − 1. Margin = EBITDA / revenue. Both as fractions. FCF = OCF + signed capex.",
          "LTM EV / EBITDA is the monitor multiple at " +
            (study.date ?? "unknown date") +
            " only. Model adjustments may differ. Blanks indicate missing or inapplicable data.",
          ...observationsByTicker
            .flat()
            .flatMap((p) =>
              [...p.fields.map((f) => ({ ...f, name: LINES[f.key] })), ...p.inputs].map((f) =>
                [
                  p.ticker,
                  p.date,
                  f.name,
                  f.amount === null ? "Unavailable" : f.amount + " " + p.currency + " m",
                  f.ref?.text,
                  f.ref?.url,
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
            ),
        ],
      );
    } catch {
      fail(true);
    }
  }

  return (
    <>
      <div className="dv-row">
        <h3>Operating comparison</h3>
        <div className="dv-buttons">
          <button
            aria-pressed={all}
            onClick={() => {
              toggle(!all);
              select(0);
            }}
          >
            {all ? "Latest only" : "Full history"}
          </button>
          <button onClick={save}>Export Excel</button>
        </div>
      </div>
      {failed && <p role="alert">Could not export the research workbook. Try again.</p>}
      <p>
        Fiscal {annual ? "years" : "quarters"} · Millions in reporting currency before model adjustments. Select a
        period to inspect each input.
      </p>
      <div className="dv-scroll">
        <table aria-label="Fiscal comparison">
          <thead>
            <tr>
              <th>Company · Period end</th>
              <th>Unit</th>
              <th>Revenue</th>
              <th>YoY</th>
              <th>EBITDA</th>
              <th>Margin</th>
              <th>Free cash flow</th>
            </tr>
          </thead>
          <tbody>
            {results.map((p, i) => (
              <tr key={p.ticker + p.date} aria-selected={p === point} onClick={() => select(i)}>
                <td>
                  <button onClick={() => select(i)}>
                    {p.ticker} · {p.date}
                  </button>
                </td>
                <td>{p.currency}</td>
                <td>{show(p.revenue)}</td>
                <td>{pct(p.growth)}</td>
                <td>{show(p.ebitda)}</td>
                <td>{pct(p.margin)}</td>
                <td>{show(p.cashFlow)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="rd-source">
        <div className="dv-eyebrow">
          {point.ticker} / FY{point.fiscalYear} {point.period !== "FY" && point.period} / {point.date} /{" "}
          {point.currency} m
        </div>
        {[...point.fields.map((field) => ({ ...field, name: LINES[field.key] })), ...point.inputs].map((field) => (
          <div key={field.name}>
            <b>
              {field.name} · {show(field.amount)}
            </b>
            {field.ref?.url ? (
              <a target="_blank" rel="noreferrer" href={field.ref.url}>
                {field.ref.text} <ExternalLink size={13} />
              </a>
            ) : (
              <span>{field.ref?.text ?? "No supported amount"}</span>
            )}
          </div>
        ))}
        <p>
          Margin = EBITDA ÷ revenue. Free cash flow = operating cash flow + signed capex.
          {point.growth !== null && point.prior
            ? " Growth = revenue ÷ " + show(point.prior.revenue) + "m at " + point.prior.date + " less one."
            : " No comparable positive prior-year revenue."}{" "}
          A dash means missing evidence or an undefined ratio.
        </p>
        {point.change && (
          <p className="dv-warn">
            The operating cash flow source changed from the prior year. Check the filing tags before interpreting the
            movement.
          </p>
        )}
      </div>
    </>
  );
}

function Filings({ companies }: { companies: Company[] }) {
  const [query, search] = useState("");
  const filings = companies
    .flatMap(({ ticker, detail }) => detail.docs.map((f) => ({ ...f, ticker })))
    .filter((f) =>
      [f.ticker, f.filed, f.accession, f.form].join(" ").toLowerCase().includes(query.toLowerCase().trim()),
    )
    .sort((a, b) => b.filed.localeCompare(a.filed));
  return (
    <>
      <h3>Filing index</h3>
      <div className="dv-tools">
        <input
          aria-label="Search SEC filings"
          placeholder="Ticker, filing date, accession or form"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <span role="status">{filings.length} filings</span>
      </div>
      {!filings.length ? (
        <p>No matching documents in these saved statements.</p>
      ) : (
        <div className="rd-docs">
          {filings.map((f) => (
            <a key={f.ticker + f.accession} href={f.url} target="_blank" rel="noreferrer">
              <b>
                {f.ticker} · {f.form}
              </b>{" "}
              {f.filed} <small>{f.accession}</small>
              <ExternalLink size={13} />
            </a>
          ))}
        </div>
      )}
    </>
  );
}

function PeerReview({ study }: { study: Study }) {
  return (
    <>
      <h3>Trading comparables · {study.date ?? "Undated saved prices"}</h3>
      <p>
        Current monitor multiples use LTM inputs. Check sector fit and adjustments before applying them. Implied values
        below are saved scenarios in USD per share.
      </p>
      {study.companies.map(({ ticker, detail, valuation, note, state, group, evEbitda }) => {
        const peers = detail.peers;
        const base = peers?.sets[0]?.price ?? null;
        const impact =
          base === null
            ? []
            : peers!.sets
                .slice(1)
                .flatMap((s) => (s.price === null ? [] : [{ ...s, impact: s.price - base }]))
                .sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
        const largest = impact[0];
        return (
          <div key={ticker} className="rd-peer">
            <Link href={"/company/" + ticker + (peers ? "?view=comps" : "")}>
              {ticker} · {group ?? "Industry unavailable"} ↗
            </Link>
            {peers ? (
              <div>
                <b>
                  EV / EBITDA {show(evEbitda, 2, "x")} · {detail.period ?? "Period unavailable"}
                </b>
                <p>{peers.note ?? "Review the selected companies against the target’s business mix."}</p>
                {largest && (
                  <p>
                    Largest omission effect · Without {largest.excluded}, the peer estimate moves from {show(base, 2)}{" "}
                    to {show(largest.price, 2)}. Test the rationale before changing the set.
                  </p>
                )}
                {state === "review" && (
                  <p className="dv-warn">{valuation?.review ?? note ?? "Review model assumptions."}</p>
                )}
              </div>
            ) : (
              <p>Open the specialist model for applicable comparisons.</p>
            )}
          </div>
        );
      })}
    </>
  );
}

export function ResearchEvidence({ study }: { study: Study }) {
  const { plan } = study;
  const deals = PRECEDENT_LIBRARY.deals.filter((d) => d.industryGroup === plan.industry);
  return (
    <section className="rd-results">
      <div className="dv-eyebrow">
        Snapshot {study.key} / {plan.frequency} / {plan.symbols.join(" · ")}
      </div>
      {plan.steps.includes("history") && <FiscalReview study={study} />}
      {plan.steps.includes("peers") && <PeerReview study={study} />}
      {plan.steps.includes("filings") && <Filings companies={study.companies} />}
      {plan.steps.includes("transactions") && (
        <details open>
          <summary>
            {plan.industry} · {deals.length} announcements
          </summary>
          {deals.map((deal) => {
            const outcome = outcomes[deal.id];
            return (
              <p key={deal.id}>
                <a href={deal.pressRelease} target="_blank" rel="noreferrer">
                  {deal.target} / {deal.acquirer}
                </a>{" "}
                · {deal.announced} ·{" "}
                {outcome ? (
                  <a target="_blank" rel="noreferrer" href={outcome.source}>
                    {outcome.status} {outcome.date}
                  </a>
                ) : (
                  "Outcome unverified"
                )}
              </p>
            );
          })}
        </details>
      )}
    </section>
  );
}
