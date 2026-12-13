import { useState, type CSSProperties } from "react";
import { ArrowLeft, ArrowRight, BookOpen, ChartNoAxesCombined, Plus, X } from "lucide-react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { longDate } from "@/workspace/format";
import { filingUrl } from "@/data/model";
import { METRIC_INFO, metrics, metricPeriodEnd, units, type ScreenRow } from "./catalog";
import { companyMatches } from "./selection";
import { Range } from "./ValuationMap";
import { headlineMethod, usd, type EvidenceField as Field } from "./inspectorView";
import { reviewSummary } from "./reviewSummary";
import { Sheet, type Desk } from "./Navigation";
import { columnName } from "./CoverageTable";
import { SavedFilings } from "./SavedFilings";
import { MetricSources } from "./MetricSources";
import type { Snapshot } from "./data";
import "./comparison.css";

function label(field: Field) {
  return field === "dcf" ? "Cash flows (DCF)" : field === "peers" ? "Peer estimate" : columnName(field);
}
function value(r: ScreenRow, k: Field) {
  return k === "dcf"
    ? usd(r.valuation?.dcf)
    : k === "peers"
      ? usd(r.valuation?.evEbitda)
      : k === "price" || k === "value"
        ? usd(r[k])
        : METRIC_INFO[k].format(r[k]);
}
const sections: [string, Field[]][] = [
  ["Valuation", ["dcf", "peers", "value", "gap", "dispersion"]],
  [
    "Scale and growth",
    ["marketCap", "enterprise", "revenue", "ebitda", "margin", "growth", "ebitdaGrowth", "gross"],
  ],
  ["Trading multiples", ["evEbitda", "evSales", "priceEarnings", "priceToBook", "priceToFfo"]],
  [
    "Balance sheet and returns",
    ["leverage", "coverage", "workingCapital", "fcfYield", "roic", "returnOnEquity", "dividendYield"],
  ],
];
type Props = {
  data: Snapshot;
  selected: string[];
  active?: ScreenRow;
  go: (d: Desk) => void;
  pick: (tickers: string[]) => void;
  mark: (ticker: string) => void;
  inspect: (row: ScreenRow, field?: Field) => void;
};

function Evidence({
  row: r,
  field: k,
  close,
  inspect,
  data,
}: Pick<Props, "data" | "inspect"> & { row: ScreenRow; field: Field; close: () => void }) {
  const name = label(k);
  const metric = metrics.find((m) => m.field === k);
  const field = k === "dcf" || k === "peers" ? null : k;
  const basis =
    k === "dcf"
      ? "Discount forecast cash flows, deduct net claims and divide by diluted shares."
      : k === "peers"
        ? "Apply the median peer EV / EBITDA to adjusted trailing EBITDA, subtract net claims and divide by diluted shares."
        : metric?.formula;
  const period = field ? metricPeriodEnd(r, field, data.date) : r.periodEnd;
  const unit = field ? units(field) : "USD/share";
  const suffix = unit === "USD/share" ? unit : unit === "$m" && field !== "marketCap" ? "USD m" : "";
  const amount = value(r, k);
  return (
    <Sheet title={r.ticker + " · " + name} close={close}>
      <div className="dv-figure">
        {amount}
        {suffix && <small> {suffix}</small>}
      </div>
      <p>
        {r.name} · {metric?.periods[0] ?? "BASE"} · {period ? longDate(period) : "Period unavailable"}
      </p>
      {amount === "—" ? (
        <p className="dv-warn">This figure is withheld, unavailable or doesn’t apply to the company’s model.</p>
      ) : (
        <p>
          {basis} {k === "value" || k === "gap" ? "Headline method · " + headlineMethod(r) : ""}
        </p>
      )}
      {r.state === "review" && <p className="dv-warn">{reviewSummary(r)}</p>}
      <p>
        Saved close {data.date ? longDate(data.date) : "date unavailable"} · {usd(r.price)} · Snapshot {data.key}
      </p>
      {field && r[field] != null && (field === "growth" || field === "ebitdaGrowth") ? (
        <SavedFilings rows={data.rows} version={data.key} date={data.date} symbols={[r.ticker]}>
          {([company]) => <MetricSources row={r} field={field} detail={company.detail} />}
        </SavedFilings>
      ) : field === "priceToFfo" && r.priceToFfo != null ? (
        <MetricSources row={r} field={field} />
      ) : (
        <p>
          {r.cik && r.accession && (
            <>
              <a href={filingUrl(r.cik, r.accession)} target="_blank" rel="noreferrer">
                Latest issuer filing ↗
              </a>{" "}
              · {r.latestFiled ? longDate(r.latestFiled) : "Date unavailable"} ·{" "}
            </>
          )}
          The latest filing may cover a different period. Check the model for individual inputs.
        </p>
      )}
      {r.state !== "closed" && (
        <button onClick={() => inspect(r, k)}>
          Inspect {r.ticker} in Monitor <ArrowRight size={15} />
        </button>
      )}
    </Sheet>
  );
}

export default function Comparison({ data, selected, active, go, pick, mark, inspect }: Props) {
  const [query, setQuery] = useState("");
  const [editing, edit] = useState(false);
  const [source, show] = useState<{ row: ScreenRow; field: Field } | null>(null);
  const rows = selected.flatMap((t) => data.rows.filter((r) => r.ticker === t));
  const options = companyMatches(data.rows, query)
    .filter((r) => !selected.includes(r.ticker))
    .slice(0, 6);
  const short = rows.length < 2;
  return (
    <main className="dv-compare">
      <div className="dv-compare-title">
        <div>
          <button onClick={() => go("Monitor")}>
            <ArrowLeft size={14} /> Back to list
          </button>
          <h1>Compare companies</h1>
          <p>
            Saved close {data.date ? longDate(data.date) : "· Mixed dates"}
            <span> · Select a figure for its unit, period and basis.</span>
          </p>
        </div>
        <div className="dv-buttons">
          {!short && (
            <button
              className="dv-edit-picks"
              aria-controls="dv-picked-companies"
              aria-expanded={editing}
              onClick={() => {
                edit(!editing);
                setQuery("");
              }}
            >
              {editing ? "Done" : "Edit " + rows.length}
            </button>
          )}
          <button disabled={!rows.length} onClick={() => go("Charts")}>
            <ChartNoAxesCombined size={16} />
            Charts
          </button>
          <button disabled={!rows.length} onClick={() => go("Research")}>
            <BookOpen size={16} />
            Research
          </button>
        </div>
      </div>
      <div id="dv-picked-companies" className={"dv-picks" + (!short && !editing ? " dv-fold" : "")}>
        {rows.map((r) => (
          <button key={r.ticker} aria-label={"Remove " + r.ticker} onClick={() => mark(r.ticker)}>
            <CompanyLogo ticker={r.ticker} name={r.name} />
            {r.ticker}
            <X size={14} />
          </button>
        ))}
        <input
          type="search"
          placeholder={rows.length === 4 ? "Replace a company" : "Add a name or ticker"}
          aria-label="Find a comparison company"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.stopPropagation();
              setQuery("");
            }
            if (e.key === "Enter" && options[0]) {
              mark(options[0].ticker);
              setQuery("");
            }
          }}
        />
        {rows.length > 0 && <button onClick={() => pick([])}>Clear all</button>}
      </div>
      {query.trim() && (
        <div className="dv-add-options">
          {options.map((r) => (
            <button
              key={r.ticker}
              onClick={() => {
                mark(r.ticker);
                setQuery("");
              }}
            >
              <Plus size={14} />
              {r.ticker} · {r.name}
            </button>
          ))}
          {!options.length && <p>No other matches. Try a different company or ticker.</p>}
        </div>
      )}
      {short && (
        <div className="dv-compare-start">
          <h2>{rows.length ? "Add another company" : "Choose up to four companies"}</h2>
          <p>Check companies on Monitor or add them above. Charts and Research keep the same order.</p>
          <div className="dv-buttons">
            {active && !selected.includes(active.ticker) && (
              <button onClick={() => mark(active.ticker)}>Add {active.name}</button>
            )}
            {!rows.length &&
              ["APD LIN", "AMZN MSFT GOOGL"].map((pair) => {
                const list = pair.split(" ");
                return (
                  list.every((t) => data.rows.some((r) => r.ticker === t)) && (
                    <button key={pair} onClick={() => pick(list)}>
                      {list.join(" / ")} <ArrowRight size={14} />
                    </button>
                  )
                );
              })}
          </div>
        </div>
      )}
      {rows.length > 0 && (
        <>
          {rows.length > 2 && (
            <p className="dv-swipe">
              Swipe across to compare all {rows.length} companies <ArrowRight size={14} />
            </p>
          )}
          <div className="dv-scroll dv-comparison-grid">
            <table aria-label="Selected companies" style={{ "--issuers": rows.length } as CSSProperties}>
              <thead>
                <tr>
                  <th scope="col">Saved figures</th>
                  {rows.map((r) => (
                    <th scope="col" key={r.ticker}>
                      <button onClick={() => inspect(r)}>
                        <CompanyLogo name={r.name} ticker={r.ticker} />
                        <span>{r.ticker}</span>
                      </button>
                      <span>{r.name}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Close · USD</th>
                  {rows.map((row) => (
                    <td key={row.ticker}>
                      <button
                        className="dv-cell"
                        aria-label={row.ticker + " Close " + value(row, "price")}
                        onClick={() => show({ row, field: "price" })}
                      >
                        {value(row, "price")}
                      </button>
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">DCF vs peers</th>
                  {rows.map((r) => (
                    <td key={r.ticker}>
                      <Range row={r} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Headline method</th>
                  {rows.map((r) => (
                    <td key={r.ticker}>{headlineMethod(r)}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Review</th>
                  {rows.map((r) => (
                    <td className="dv-compare-warning" key={r.ticker}>
                      {reviewSummary(r) || (r.state === "closed" ? r.note : "No flag")}
                    </td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Period end</th>
                  {rows.map((r) => (
                    <td key={r.ticker}>{r.periodEnd ?? "—"}</td>
                  ))}
                </tr>
                <tr>
                  <th scope="row">Fiscal year end</th>
                  {rows.map((r) => (
                    <td key={r.ticker}>{r.fiscalEnd ?? "—"}</td>
                  ))}
                </tr>
              </tbody>
              {sections.map(([heading, fields]) => (
                <tbody key={heading}>
                  <tr className="dv-compare-band">
                    <th scope="rowgroup" colSpan={rows.length + 1}>
                      <span>{heading}</span>
                    </th>
                  </tr>
                  {fields.map((k) => (
                    <tr key={k}>
                      <th scope="row">{label(k)}</th>
                      {rows.map((row) => (
                        <td key={row.ticker}>
                          <button
                            className="dv-cell"
                            aria-label={row.ticker + " " + label(k) + " " + value(row, k)}
                            onClick={() => show({ row, field: k })}
                          >
                            {value(row, k)}
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
          <p>
            Cash flows ● · Peer estimates ■ · Center marks the saved close. Scale capped at ±100%. Sales, EV and
            EBITDA in USD millions. A dash marks missing or inapplicable figures.
          </p>
        </>
      )}
      {source && <Evidence {...source} data={data} close={() => show(null)} inspect={inspect} />}
    </main>
  );
}
