import { ArrowRight, ArrowUpRight, ChevronDown, LockKeyhole, MousePointer2 } from "lucide-react";
import Link from "next/link";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { terminalHref } from "@/terminal/marketLink";
import { perShare, signedPercent } from "@/workspace/format";
import { METRIC_INFO, missingReason, type Metric, type ScreenRow } from "./screen";

interface Props {
  row: ScreenRow;
  locked: boolean;
  onRelease: () => void;
  picked: boolean;
  full: boolean;
  pinned: boolean;
  onCompare: () => void;
  onPin: () => void;
}

const kinds = { operating: "Operating", bank: "Bank", insurer: "Insurer", reit: "REIT", parts: "Sum of the parts" };
const operatingMetrics: Metric[] = ["marketCap", "offHigh", "evEbitda", "priceEarnings", "growth", "margin", "netDebtToEbitda"];
const specialistMetrics: Metric[] = ["marketCap", "offHigh", "priceEarnings", "priceToBook", "returnOnEquity", "dividendYield"];

function Fundamentals({ row }: { row: ScreenRow }) {
  const metrics = row.kind === "operating" ? operatingMetrics : specialistMetrics;
  return (
    <dl className="market-fundamentals" aria-label="Fundamentals">
      {metrics.map((metric) => {
        const info = METRIC_INFO[metric];
        const missing = row[metric] === null ? missingReason(row, metric) : null;
        return (
          <div key={metric} title={missing ?? info.label}>
            <dt>{row.kind === "reit" && metric === "priceEarnings" ? "P / FFO" : info.short}</dt>
            <dd className={`figures ${missing ? "text-ink-3" : "italic"}`} title={missing ?? undefined}>
              {info.format(row[metric])}
              {missing && <span className="sr-only"> {missing}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

type Mark = { label: string; value: number | null; basis?: string };

function MethodBars({ row }: { row: ScreenRow }) {
  const { valuation, method, price } = row;
  const marks: Mark[] = valuation
    ? [
        { label: "DCF", value: valuation.dcf },
        { label: "Peer EV / EBITDA", value: valuation.evEbitda },
        { label: "Peer P/E", value: valuation.priceEarnings },
      ].sort((a, b) => Number(b.label === method) - Number(a.label === method))
    : [{ label: method ?? "Model", value: row.value }, ...(row.methods ?? [])];
  // Clip only the drawing. Missing and non-positive results have no length.
  const peak = Math.max(price ?? 0, ...marks.flatMap(({ value }) => value === null ? [] : [value]));
  const max = price !== null && price > 0 ? Math.min(peak, 3 * price) : peak;
  const position = (amount: number) => `${amount > max ? 100 : (96 * amount) / max}%`;
  const bar = ({ label, value, basis }: Mark) => {
    const overflow = value !== null && value > max;
    const missing = value === null ? row.withheld ? row.note : `No ${label} estimate available` : null;
    return (
      <div key={label} className="method-row" title={missing ?? basis}>
        <div className="flex justify-between gap-2">
          <span>{label === "DCF" ? "Discounted cash flow" : label}</span>
          <b className="figures" title={value !== null && value <= 0 ? perShare(value) : undefined}>
            {value !== null && value <= 0 ? "N/M" : perShare(value)}
            {overflow && <span className="sr-only"> above the displayed range</span>}
          </b>
        </div>
        <div className="method-track" aria-hidden>
          {value !== null && value > 0 && (
            <div data-lead={method === label || undefined} data-overflow={overflow || undefined} style={{ width: position(value) }} />
          )}
          {price !== null && price > 0 && <i style={{ left: position(price) }} />}
        </div>
      </div>
    );
  };
  return (
    <div className="method-bars">
      <h3>Valuation by method</h3>
      {marks.slice(0, 3).map(bar)}
      {marks.length > 3 && (
        <details>
          <summary>{marks.length - 3} more {marks.length === 4 ? "method" : "methods"}</summary>
          {marks.slice(3).map(bar)}
        </details>
      )}
      {price !== null && price > 0 && (
        <p className="text-note text-ink-2">
          <span aria-hidden>│ </span>Market price{peak > max && " · ▸ Above 3× market price"}
        </p>
      )}
    </div>
  );
}

export function MarketDetail({ row, picked, full, pinned, onCompare, onPin, locked, onRelease }: Props) {
  const { ticker, name, valuation, method, value, price, gap } = row;
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const bodyId = useId();
  const notice = row.withheld ? row.note : valuation?.review ?? row.note;
  useLayoutEffect(() => {
    // Near the top of a short viewport, a sticky panel cannot move above the start of the map.
    // Reveal the actions after a deliberate tap without moving the page on a desktop hover.
    if ((expanded || locked) && window.matchMedia("(width < 64rem)").matches) {
      panel.current?.scrollIntoView({ block: "nearest" });
    }
  }, [expanded, locked]);
  return (
    <aside ref={panel} className="market-detail" aria-label="Selected company" data-locked={locked || undefined} data-expanded={expanded || undefined}>
      <div className="market-selection">
        {locked ? (
          <span>
            <LockKeyhole aria-hidden size={12} /> Locked ·{" "}
            <button type="button" onClick={onRelease} className="market-release">
              <span className="hover-copy">Resume hover</span><span className="touch-copy">Unlock</span>
            </button>
          </span>
        ) : (
          <span>
            <MousePointer2 aria-hidden size={12} />
            <span className="hover-copy">Hovering · Click a tile to lock</span>
            <span className="touch-copy">Tap a tile to lock</span>
          </span>
        )}
        <button type="button" className="market-expand" aria-controls={bodyId} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Hide details" : "Details"} <ChevronDown aria-hidden size={14} />
        </button>
      </div>
      <div className="market-identity">
        <CompanyLogo ticker={ticker} name={name} className="size-9" />
        <div className="min-w-0">
          <h2>{name}</h2>
          <p>{ticker} · {row.group ?? row.sector}</p>
          <p className="market-mobile-method">
            {row.kind !== "operating" && row.kind !== "parts" && `${kinds[row.kind]} · `}
            {method ?? (row.withheld ? "Withheld" : "No value")}{row.state === "review" && <span className="text-warning"> · Under review</span>}
          </p>
        </div>
      </div>
      <div className="market-quote">
        <p className="market-basis">
          <span>
            {kinds[row.kind]} · {method ? `${method} per share` : row.withheld ? "Withheld" : "No value per share"}
            {row.state === "review" && <span className="text-warning"> · Under review</span>}
          </span>
          {gap !== null && <span aria-hidden>Model vs. Price</span>}
        </p>
        <div className="price-pair figures">
          <strong title={value === null ? missingReason(row, "value") : undefined}>{perShare(value)}</strong>
          {gap !== null && (
            <b className={gap < 0 ? "text-error" : "text-sourced"} title={METRIC_INFO.gap.label}>
              <span className="sr-only">Model vs. Price </span>{signedPercent(gap)}
            </b>
          )}
        </div>
        <p className="market-price">Market price <b className="figures text-sourced">{perShare(price)}</b></p>
      </div>
      <div className="market-detail-body" id={bodyId}>
        {row.state !== "closed" && (
          <>
            <MethodBars key={ticker} row={row} />
            <Fundamentals row={row} />
          </>
        )}
        {notice && (
          <div className="market-notice">
            <b className="text-warning">{row.state === "review" ? "Under review" : "Model note"}</b>
            <p className="text-ink-2">{notice}</p>
          </div>
        )}
      </div>
      <div className="market-actions">
        {row.state !== "closed" && (
          <>
            <Link href={`/company/${ticker}`} prefetch={false} className="market-open" aria-label="Open valuation">
              <span><span className="action-prefix">Open </span>Valuation</span> <ArrowRight aria-hidden size={16} />
            </Link>
            <Link href={terminalHref([ticker])} prefetch={false} className="market-terminal" aria-label="Open in Terminal">
              <span><span className="action-prefix">Open in </span>Terminal</span> <ArrowUpRight aria-hidden size={14} />
            </Link>
            <button type="button" aria-pressed={picked} disabled={full && !picked} onClick={onCompare}>
              {picked ? "Remove" : "Compare"}
            </button>
          </>
        )}
        <button type="button" aria-pressed={pinned} onClick={onPin}>
          {pinned ? "Unfollow" : "Follow"}
        </button>
      </div>
    </aside>
  );
}
