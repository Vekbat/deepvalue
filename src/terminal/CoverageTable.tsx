import { memo, useLayoutEffect, useRef } from "react";
import { ArrowDown, ArrowUp, Info } from "lucide-react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { METRIC_INFO, type ScreenRow, type Metric } from "./catalog";
import type { Sort } from "./filters";
import { Range } from "./ValuationMap";
import { usd, type EvidenceField } from "./inspectorView";
import { reviewSummary } from "./reviewSummary";
import { longDate } from "@/workspace/format";

/** "Dec 8, 2026" as "Dec 8 '26": a carried issuer's date in the row, narrow enough for the close column on a phone. */
const shortDate = (iso: string) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) + " '" + String(year).slice(2);
};

// Preserve horizontal scroll and account for the sticky heading after a rotation.
export function revealRow(row: HTMLElement | null | undefined) {
  const list = row?.closest<HTMLElement>(".dv-coverage");
  if (!list || !row) return;
  const bounds = list.getBoundingClientRect(),
    item = row.getBoundingClientRect();
  const top = bounds.top + (list.querySelector("thead")?.getBoundingClientRect().height ?? 0);
  if (item.top < top) list.scrollTop += item.top - top;
  else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
}

export function columnName(field: Sort) {
  if (field === "ticker") return "Company";
  return (
    (
      {
        price: "Close",
        value: "Headline",
        gap: "Value gap",
        marketCap: "Market cap",
        growth: "FY growth",
        margin: "Margin",
      } as Partial<Record<Metric, string>>
    )[field] ?? METRIC_INFO[field].short
  );
}

type RowActions = {
  openModel: (ticker: string) => void;
  mark: (ticker: string) => void;
  inspect: (row: ScreenRow, field?: EvidenceField) => void;
  highlight: (ticker: string) => void;
};

type RowProps = RowActions & {
  row: ScreenRow;
  current: boolean;
  checked: boolean;
  columns: Metric[];
};
const CoverageRow = memo(function CoverageRow({
  row: r,
  current,
  checked,
  columns,
  mark,
  inspect,
  highlight,
  openModel,
}: RowProps) {
  const tab = current ? 0 : -1;
  const tick = r.ticker;
  const quote = usd(r.price);
  const explanation = reviewSummary(r);
  return (
    <tr
      tabIndex={tab}
      data-ticker={tick}
      aria-selected={current}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const sibling = (
            e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling
          ) as HTMLTableRowElement | null;
          if (sibling?.dataset.ticker) {
            highlight(sibling.dataset.ticker);
            sibling.focus({ preventScroll: true });
            sibling.scrollIntoView({ block: "nearest", inline: "nearest" });
          }
        } else if (e.target === e.currentTarget) {
          if (e.key === "Enter" && r.state !== "closed") openModel(tick);
          if (e.key === " ") {
            e.preventDefault();
            mark(tick);
          }
        }
      }}
      onClick={() => inspect(r)}
    >
      <td>
        <div className="dv-ticker">
          <label className="dv-check" onClick={(e) => e.stopPropagation()}>
            <input
              aria-label={"Compare " + tick}
              type="checkbox"
              tabIndex={tab}
              checked={checked}
              onChange={() => mark(tick)}
            />
          </label>
          <button
            tabIndex={tab}
            aria-label={"Inspect " + tick + (explanation ? " Review " : " ") + r.name}
            aria-describedby={explanation ? "review-" + tick : undefined}
            title={r.name}
          >
            <CompanyLogo ticker={tick} name={r.name} className="size-6" />
            <span className="dv-stock">
              <b>{tick}</b>{" "}
              {explanation && (
                // A carried issuer's row is its last good release's (scripts/refresh/carried.ts): it says so in the row.
                <span className="dv-flag" title={explanation} data-carried-flag={r.carriedAsOf}>
                  {r.carriedAsOf ? "Not updated" : "Review"}
                </span>
              )}{" "}
              <span className="dv-company">{r.name}</span>
            </span>
          </button>
          {explanation && (
            <span id={"review-" + tick} hidden>
              {explanation}
            </span>
          )}
        </div>
      </td>
      <td className="dv-close">
        <button
          tabIndex={tab}
          className="dv-cell"
          aria-label={tick + " saved close " + quote + (r.carriedAsOf ? ", as of " + longDate(r.carriedAsOf) + ", not updated" : "")}
          onClick={(e) => {
            e.stopPropagation();
            inspect(r, "price");
          }}
        >
          {quote}
          {r.carriedAsOf && <small className="dv-carried" data-carried-asof={r.carriedAsOf}>as of {shortDate(r.carriedAsOf)}</small>}
        </button>
      </td>
      <td className="dv-visual">
        <Range row={r} />
      </td>
      {(["dcf", "peers"] as const).map((field) => {
        const value = field === "dcf" ? r.valuation?.dcf : r.valuation?.evEbitda;
        return (
          <td className="dv-expanded" key={field}>
            {value == null ? (
              "—"
            ) : (
              <button
                tabIndex={tab}
                className="dv-cell"
                aria-label={tick + (field === "dcf" ? " DCF estimate " : " peer estimate ") + usd(value)}
                onClick={(e) => {
                  e.stopPropagation();
                  inspect(r, field);
                }}
              >
                {usd(value)}
              </button>
            )}
          </td>
        );
      })}
      {columns.map((k) =>
        k === "price" ? null : (
          <td className="dv-expanded" key={k}>
            <button
              tabIndex={tab}
              className="dv-cell"
              aria-label={
                tick +
                " " +
                METRIC_INFO[k].label +
                " " +
                METRIC_INFO[k].format(r[k]) +
                ((k === "gap" || k === "value") && r[k] != null && r.method ? " " + r.method : "")
              }
              onClick={(e) => {
                e.stopPropagation();
                inspect(r, k);
              }}
            >
              {METRIC_INFO[k].format(r[k])}
              {(k === "gap" || k === "value") && r[k] != null && <small>{r.method}</small>}
            </button>
          </td>
        ),
      )}
    </tr>
  );
});

type Props = RowActions & {
  rows: ScreenRow[];
  selected?: string;
  compare: string[];
  columns: Metric[];
  sort: Sort;
  desc: boolean;
  sortBy: (field: Sort) => void;
  full: boolean;
  explain: () => void;
};
export function CoverageTable({
  rows,
  selected,
  compare,
  columns,
  sort,
  desc,
  sortBy,
  full,
  explain,
  ...actions
}: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTop = 0;
    // A restored or shared screen may select a company well beyond the first page.
    revealRow(element.querySelector<HTMLElement>("tr[aria-selected=true]"));
  }, [rows]);
  useLayoutEffect(() => {
    if (!full && scroller.current) scroller.current.scrollLeft = 0;
  }, [full]);
  function heading(k: Sort) {
    const active = k === sort;
    const Icon = desc ? ArrowDown : ArrowUp;
    return (
      <th
        key={k}
        scope="col"
        className={k === "ticker" ? "dv-issuer-col" : k === "price" ? "dv-close" : "dv-expanded"}
        aria-sort={active ? (desc ? "descending" : "ascending") : "none"}
      >
        <button onClick={() => sortBy(k)} aria-label={"Sort by " + columnName(k)}>
          {columnName(k)}
          {active && <Icon size={13} />}
        </button>
      </th>
    );
  }
  return (
    <>
      <div className={"dv-scroll dv-coverage" + (full ? " dv-full" : "")} ref={scroller} tabIndex={-1}>
        <table aria-label="Monitor companies" aria-describedby="monitor-basis">
          <thead>
            <tr>
              {heading("ticker")}
              {heading("price")}
              <th scope="col" className="dv-visual">
                <button onClick={explain} aria-label="DCF Peers · How to read the estimates">
                  <span className="dv-dot" />
                  DCF <i /> <span className="dv-square" />
                  Peers
                </button>
              </th>
              <th className="dv-expanded" scope="col">
                DCF
              </th>
              <th className="dv-expanded" scope="col">
                Peers
              </th>
              {columns.map((k) => (k === "price" ? null : heading(k)))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <CoverageRow
                {...actions}
                key={r.ticker}
                row={r}
                current={selected === r.ticker}
                checked={compare.includes(r.ticker)}
                columns={columns}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="dv-basis" id="monitor-basis">
        <span>
          <i className="dv-dot" /> Cash flows (DCF)
        </span>
        <span>
          <i className="dv-square" /> Peers (EV / EBITDA)
        </span>
        <span>│ Saved close</span>
        <span>USD/share · ±100% scale</span>
        <button onClick={explain}>
          <Info size={13} /> Read the figures
        </button>
      </div>
    </>
  );
}
