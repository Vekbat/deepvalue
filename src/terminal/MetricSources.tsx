import type { SourcedValue } from "@/data/model";
import { dollarsAsMillions } from "@/workspace/format";
import type { Research } from "./data";
import type { Metric, ScreenRow } from "./catalog";

export function Source({ d, v }: { d: Research; v: SourcedValue | null }) {
  if (!v) return <>Unavailable</>;
  const src = v.source;
  if (src.kind !== "reported") return <>{src.kind === "derived" ? src.formula : src.label}</>;
  const doc = d.docs.find((f) => f.accession === d.filings[src.filing]?.accession);
  return doc ? (
    <a href={doc.url} target="_blank" rel="noreferrer">
      {src.tag} · {doc.filed} ↗
    </a>
  ) : (
    <>{src.tag} · Filing link unavailable</>
  );
}

export function MetricSources({
  row,
  field,
  detail,
}: {
  row: ScreenRow;
  field: Metric;
  detail?: Research | null;
}) {
  if (row[field] == null) return null;
  if (field === "priceToFfo" && row.price != null && row.priceToFfo != null && row.priceToFfo > 0) {
    const denominator = row.price / row.priceToFfo;
    const source = row.ffoFiling;
    const adjusted = source && Math.abs(denominator - source.perShare) > 1e-7;
    return (
      <>
        <p>FFO per diluted share and unit · ${denominator.toFixed(4)} from the saved close divided by P / FFO.</p>
        {source ? (
          <p>
            <a href={source.url} target="_blank" rel="noreferrer">
              {row.ticker} {source.form} · {row.ffoPeriodEnd} ↗
            </a>{" "}
            · {source.basis === "computed" ? "Calculated from filing totals" : "Reported"} · $
            {source.perShare.toFixed(4)}.
            {adjusted && " The model adjusts the filing figure. Open the company for the reconciliation."}
          </p>
        ) : (
          <p>The REIT model derives this denominator. No matching annual FFO filing is available.</p>
        )}
      </>
    );
  }
  if (!detail || !["growth", "ebitdaGrowth"].includes(field)) return null;
  const years = detail.history.slice(-2);
  if (years.length !== 2 || years[1].date !== row.fiscalEnd) return <p>Matching fiscal statements unavailable.</p>;
  return (
    <div className="dv-sources-fy">
      {years.map((y) => {
        const fact = field === "growth" ? y.revenue : y.ebitda;
        return (
          <p key={y.date}>
            {row.ticker} · {y.date} · {field === "growth" ? "Sales" : "Unadjusted EBITDA"} ·{" "}
            {fact ? dollarsAsMillions(fact.value, 1) + "m USD" : "Unavailable"}
            <br />
            <Source d={detail} v={fact} />
            {field === "ebitdaGrowth" && (
              <>
                <br />
                Operating income · <Source d={detail} v={y.operatingIncome} /> · D&amp;A ·{" "}
                <Source d={detail} v={y.da} />
              </>
            )}
          </p>
        );
      })}
    </div>
  );
}
