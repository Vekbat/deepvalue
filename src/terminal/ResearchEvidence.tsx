import { terminalSources } from "@/export/market";
import { useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { longDate } from "@/workspace/format";
import type { Company } from "./linkedResearch";
import { reviewSummary } from "./reviewSummary";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import type { ResearchPlan } from "@/ai/researchPlan";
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
export type Study = { companies: Company[]; plan: ResearchPlan; key: string; date: string | null };

function FiscalReview({ study, preview }: { study: Study; preview: boolean }) {
  const source = useRef<HTMLDivElement>(null);
  const [expanded, expand] = useState(!preview);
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
  const missing = study.companies.filter((_, i) => !observationsByTicker[i].length);
  if (!point) return <p>No saved figures for the requested periods.</p>;
  const company = study.companies.find((c) => c.ticker === point.ticker)!;
  const fields = [...point.fields.map((field) => ({ ...field, name: LINES[field.key] })), ...point.inputs];
  const period = "FY" + point.fiscalYear + (point.period === "FY" ? "" : " " + point.period);
  function inspect(index: number) {
    select(index);
    expand(true);
    source.current?.scrollIntoView({ block: "nearest" });
  }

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
          ...terminalSources(study),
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
        <h2>{preview ? "Latest fiscal results" : "Operating comparison"}</h2>
        <span className="rd-hint">
          Before model adjustments · <span id="rd-period-hint">Select a period for sources</span>
        </span>
        <div className="dv-buttons">
          <button
            aria-pressed={all}
            onClick={() => {
              toggle(!all);
              const offset = study.companies.findIndex((c) => c.ticker === point.ticker);
              select(
                observationsByTicker
                  .slice(0, offset)
                  .reduce((n, points) => n + (all ? Math.min(1, points.length) : points.length), 0),
              );
            }}
          >
            {all ? "Latest only" : "Full history"}
          </button>
          <button onClick={save}>Export Excel</button>
        </div>
      </div>
      {failed && <p role="alert">Could not export the research workbook. Try again.</p>}
      <p className="rd-subtitle">
        {annual ? "Fiscal years" : "Fiscal quarters"} · Millions before model adjustments. Select a period for its
        sources.<span className="rd-paired"> FCF means free cash flow.</span>
      </p>
      {missing.length > 0 && (
        <p className="dv-warn">No saved periods for {missing.map((c) => c.ticker).join(", ")}.</p>
      )}
      <div className="dv-scroll">
        <table aria-label="Fiscal comparison" className="rd-fiscal">
          <thead>
            <tr>
              <th>Company · Period</th>
              <th>
                Revenue<small className="rd-paired">YoY</small>
              </th>
              <th className="rd-standalone">YoY</th>
              <th>
                EBITDA<small className="rd-paired">Margin</small>
              </th>
              <th className="rd-standalone">Margin</th>
              <th>
                <span className="rd-standalone">Free cash flow</span>
                <span className="rd-paired">FCF</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {results.map((p, i) => (
              <tr key={p.ticker + p.date} aria-selected={p === point} onClick={() => inspect(i)}>
                <td>
                  <button aria-controls="rd-inputs" aria-describedby="rd-period-hint">
                    <CompanyLogo
                      ticker={p.ticker}
                      name={study.companies.find((c) => c.ticker === p.ticker)!.name}
                    />
                    <span>
                      <b>{p.ticker}</b> · FY{p.fiscalYear}
                      {p.period !== "FY" && " " + p.period}
                      <small>
                        {p.date} · {p.currency} m
                      </small>
                    </span>
                  </button>
                </td>
                <td>
                  {show(p.revenue)}
                  <small className="rd-paired">{pct(p.growth)}</small>
                </td>
                <td className="rd-standalone">{pct(p.growth)}</td>
                <td>
                  {show(p.ebitda)}
                  <small className="rd-paired">{pct(p.margin)}</small>
                </td>
                <td className="rd-standalone">{pct(p.margin)}</td>
                <td>{show(p.cashFlow)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div id="rd-inputs" ref={source} className="rd-source" role="region" aria-label="Selected period sources">
        <div className="dv-eyebrow" aria-live="polite">
          {point.ticker} · {period} · {point.date} · {point.currency} m
        </div>
        {fields.slice(0, expanded ? fields.length : 1).map((field) => (
          <div key={field.name}>
            <b>
              {field.name} · {show(field.amount)}
            </b>
            {field.ref?.url ? (
              <a
                target="_blank"
                rel="noreferrer"
                href={field.ref.url}
                aria-label={[point.ticker, period, field.name, point.currency + " m", "SEC", field.ref.text].join(
                  " · ",
                )}
              >
                SEC · {field.ref.text} <ExternalLink size={13} />
              </a>
            ) : (
              <span>{field.ref?.text ?? "No supported amount"}</span>
            )}
          </div>
        ))}
        {expanded && (
          <p>
            Margin = EBITDA ÷ revenue. Free cash flow = operating cash flow + signed capex.
            {point.growth !== null && point.prior
              ? " Growth = revenue ÷ " + show(point.prior.revenue) + "m at " + longDate(point.prior.date) + " less one."
              : " No comparable positive prior-year revenue."}{" "}
            A dash means missing evidence or an undefined ratio.
          </p>
        )}
        {company.state === "review" && <p className="dv-warn">{reviewSummary(company)}</p>}
        {point.change && (
          <p className="dv-warn">
            The operating cash flow source changed from the prior year. Check the filing tags before interpreting
            the movement.
          </p>
        )}
        <button aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? "Show revenue only" : "All inputs and calculations"}
        </button>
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
      <h3>Trading comparables · {study.date ? longDate(study.date) : "Undated saved prices"}</h3>
      <p>
        Current monitor multiples use LTM inputs. Check sector fit and adjustments before applying them. Implied
        values below are saved scenarios in USD per share.
      </p>
      {study.companies.map((company) => {
        const { ticker, detail, state, group, evEbitda } = company;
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
                  EV / EBITDA {show(evEbitda, 2, "x")} · Adjusted EBITDA{" "}
                  {show(company.ebitda === null ? null : company.ebitda / 1e6)} USD m ·{" "}
                  {detail.period ?? "Period unavailable"}
                </b>
                <p>
                  {peers.note?.replace(/\b\d{4}-\d{2}-\d{2}\b/g, longDate) ??
                    "Review the selected companies against the target’s business mix."}
                </p>
                {largest && (
                  <p>
                    {largest.impact === 0
                      ? `The peer estimate stays at ${show(base, 2)} USD per share for every available omission.`
                      : show(base, 2) === show(largest.price, 2)
                        ? "The largest omission effect is less than one cent per share."
                        : `Largest omission effect · Without ${largest.excluded}, the peer estimate moves from ${show(base, 2)} to ${show(largest.price, 2)} USD per share. Test the rationale before changing the set.`}
                  </p>
                )}
                {state === "review" && <p className="dv-warn">{reviewSummary(company)}</p>}
              </div>
            ) : (
              <p>{reviewSummary(company) || "Open the specialist model for applicable comparisons."}</p>
            )}
          </div>
        );
      })}
    </>
  );
}

export function ResearchEvidence({ study, preview = false }: { study: Study; preview?: boolean }) {
  const { plan } = study;
  const deals = PRECEDENT_LIBRARY.deals.filter((d) => d.industryGroup === plan.industry);
  return (
    <section className="rd-results">
      {plan.steps.includes("history") && <FiscalReview study={study} preview={preview} />}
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
                · {longDate(deal.announced)} ·{" "}
                {outcome ? (
                  <a target="_blank" rel="noreferrer" href={outcome.source}>
                    {outcome.status} {longDate(outcome.date)}
                  </a>
                ) : (
                  "Outcome unverified"
                )}
              </p>
            );
          })}
        </details>
      )}
      <small>
        Snapshot {study.key} · {plan.frequency} · {plan.symbols.join(" · ")}
      </small>
    </section>
  );
}
