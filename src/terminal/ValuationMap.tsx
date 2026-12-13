import { memo } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { longDate } from "@/workspace/format";
import { usd } from "./inspectorView";
import type { ScreenRow } from "./catalog";
import { position, positionNames, positions, type Filter, type Position, type Screen } from "./filters";

// A mark shares the same distance from the close in the overview and the row.
// Non-comparable base cases stay in the table, outside the map.
function offsets(row: ScreenRow) {
  const { dcf, evEbitda } = row.valuation!;
  return [dcf! / row.price! - 1, evEbitda! / row.price! - 1] as const;
}
const cap = (n: number) => Math.max(-1, Math.min(1, n));
const depth = (n: number) => +(40 - cap(n) * 37).toFixed(1);

const Distribution = memo(function Distribution({ rows }: { rows: ScreenRow[] }) {
  const points = rows.map(offsets).sort(([a, b], [c, d]) => a + b - (c + d));
  const width = Math.max(1, points.length) * 2;
  const sparse = points.length <= 12;
  // Draw each series in one path. Individual issuer values are accessible in the table below.
  let stems = "",
    cash = "",
    peers = "";
  points.forEach(([a, b], i) => {
    const x = 2 * i + 1,
      d = depth(a),
      e = depth(b);
    stems += "M" + x + " " + d + "V" + e;
    cash += "M" + x + " " + d + "v0.1";
    peers += "M" + x + " " + e + "v0.1";
  });
  return (
    <svg
      aria-hidden="true"
      className={sparse ? "dv-sparse" : undefined}
      viewBox={"0 0 " + width + " 80"}
      preserveAspectRatio="none"
    >
      <path
        d={"M0 40H" + width}
        stroke="var(--dv-axis)"
        strokeWidth=".85"
        vectorEffect="non-scaling-stroke"
      />
      <path d={stems} stroke="var(--dv-stem)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <path
        d={cash}
        stroke="var(--salmon)"
        strokeWidth={sparse ? 4.5 : 1.55}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={peers}
        stroke="var(--mint)"
        strokeWidth={sparse ? 4 : 1.45}
        strokeLinecap="square"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

export function Range({ row }: { row: ScreenRow }) {
  if (!position(row))
    return (
      <span className="dv-method-label">
        {row.value == null ? (
          row.note?.startsWith("Valuation withheld") ? (
            "Withheld"
          ) : (
            "Unavailable"
          )
        ) : (
          <>
            {row.method} <b>{usd(row.value)}</b>
          </>
        )}
      </span>
    );
  const [a, b] = offsets(row);
  const x = (v: number) => +(60 + 52 * cap(v)).toFixed(2);
  const close = row.price!,
    cash = row.valuation!.dcf!,
    peers = row.valuation!.evEbitda!;
  const clipped = a > 1 || b > 1;
  const label =
    "DCF " +
    usd(cash) +
    (a > 1 ? " (capped)" : "") +
    " and peers " +
    usd(peers) +
    (b > 1 ? " (capped)" : "") +
    " vs close " +
    usd(close);
  return (
    <svg role="img" viewBox="0 0 120 22" aria-label={label} className="dv-range">
      <path d="M60 0V22" stroke="var(--dv-axis)" strokeWidth="1" />
      <line x1={x(a)} y1="11" x2={x(b)} y2="11" stroke="var(--dv-stem)" strokeWidth="1.8" />
      <circle cx={x(a)} cy={Math.abs(x(a) - x(b)) < 7 ? 7 : 11} r="4" fill="var(--salmon)" />
      <rect
        x={x(b) - 3.6}
        y={Math.abs(x(a) - x(b)) < 7 ? 11.4 : 7.4}
        width="7.2"
        height="7.2"
        fill="var(--mint)"
      />
      {clipped && <path d="M116 6l3 5-3 5" stroke="currentColor" strokeWidth="1.5" fill="none" />}
    </svg>
  );
}

function explanation(s: Screen, f: Filter) {
  const { groups, eligible, total } = s;
  const reviews = groups.split.filter((r) => r.state === "review").length;
  if (!total) return <>No companies match the current filters. Clear a condition to broaden the list.</>;
  if (!eligible)
    return (
      <>
        The comparison needs a positive close, discounted cash flow estimate and peer estimate. Check the company
        method below.
      </>
    );
  if (f.position === "equal")
    return (
      <>
        At least one estimate matches the saved close for{" "}
        <strong>
          {groups.equal.length} of {eligible}
        </strong>{" "}
        eligible companies.
      </>
    );
  if (f.position === "below" || f.position === "above")
    return (
      <>
        Both estimates sit {f.position} the saved close for{" "}
        <strong>
          {groups[f.position].length} of {eligible}
        </strong>{" "}
        eligible companies. Select a company to test its assumptions.
      </>
    );
  return (
    <>
      <strong>
        {groups.split.length} of {eligible} eligible companies
      </strong>{" "}
      have one estimate above the saved close and one below.{" "}
      {reviews > 0 && (
        <>
          <strong>{reviews}</strong> {reviews === 1 ? "needs" : "need"} review.
        </>
      )}
    </>
  );
}

type MapProps = {
  screen: Screen;
  filter: Filter;
  date: string | null;
  compact: boolean;
  toggle: () => void;
  apply: (status?: Position) => void;
  explain: () => void;
};
export function ValuationMap({ screen, filter, date, compact, toggle, apply, explain }: MapProps) {
  const { groups, eligible, total } = screen;
  const current = filter.position;
  const title = !eligible
    ? total
      ? "How are these companies valued?"
      : "No matching companies"
    : current === "below"
      ? "Where are both estimates lower?"
      : current === "above"
        ? "Where are both estimates higher?"
        : current === "equal"
          ? "Which estimates match the close?"
          : "Where do the models disagree?";
  const bands = positions.filter((k) => k !== "equal" || groups.equal.length || current === k);
  const Toggle = compact ? ChevronDown : ChevronUp;
  return (
    <section className={"dv-map" + (compact ? " dv-compact" : "")} aria-label="Valuation overview">
      <div className="dv-map-intro">
        <div className="dv-map-context">
          <span className="dv-eyebrow">
            Monitor <i>/</i> {total} {total === 1 ? "company" : "companies"}
          </span>
          <span className="dv-asof">Saved close {date ? longDate(date) : "· Mixed dates"}</span>
        </div>
        <h1>{title}</h1>
        <p>{explanation(screen, filter)}</p>
      </div>
      {eligible > 0 ? (
        <div className="dv-map-plot">
          <div className="dv-map-key">
            <button onClick={explain}>One line per company · Center marks its close</button>
            <span>Capped at ±100%</span>
          </div>
          <div className="dv-bands" role="group" aria-label="Filter by estimates relative to close">
            {bands.map((key) => (
              <button
                key={key}
                aria-pressed={current === key}
                style={{ flexGrow: Math.max(groups[key].length / eligible, 0.12) }}
                onClick={() => apply(current === key ? undefined : key)}
              >
                <Distribution rows={groups[key]} />
                <span>
                  <strong>{groups[key].length}</strong>
                  {positionNames[key]}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="dv-map-empty">
          {current && <button onClick={() => apply()}>Clear comparison filter</button>}
          <button onClick={explain}>How valuations work</button>
        </div>
      )}
      <button
        className="dv-map-toggle"
        onClick={toggle}
        aria-expanded={!compact}
        aria-label={compact ? "Expand valuation overview" : "Collapse valuation overview"}
      >
        <Toggle size={17} />
      </button>
    </section>
  );
}
