import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { longDate, perShare, signedPercent } from "@/workspace/format";
import { reviewBasis, type ScreenRow } from "./screen";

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

export function MarketDetail({ row, picked, full, pinned, onCompare, onPin, locked, onRelease }: Props) {
  const { ticker, name, valuation, method, value, price, gap } = row;
  const methods: [string, number | null][] = valuation
    ? [
        ["Peer P/E", valuation.priceEarnings],
        ["Peer EV / EBITDA", valuation.evEbitda],
        ["DCF", valuation.dcf],
      ]
    : [[method ?? "Model", value]];
  const max = Math.max(price ?? 0, ...methods.map(([, v]) => v ?? 0));
  const position = (amount: number) => `${max > 0 ? (96 * amount) / max : 0}%`;
  const notice = reviewBasis(row);
  return (
    <aside className="market-detail" data-carried={row.carriedAsOf} aria-label="Selected company">
      <div className="flex items-center gap-3">
        <CompanyLogo ticker={ticker} name={name} className="size-10" />
        <div className="min-w-0">
          <h2>{name}</h2>
          <p className="text-ink-2">
            {ticker} · {row.group ?? row.sector}
          </p>
          <p className="market-mobile-method">
            {method ?? "No value"}
            {row.state === "review" && <span className="text-warning"> · {row.carriedAsOf ? "Not updated" : "Review"}</span>}
          </p>
        </div>
      </div>
      <div>
        <p className="eyebrow">{method ?? "No value"} · per share</p>
        <div className="price-pair">
          <strong>{perShare(value)}</strong>
          {gap !== null && <b className={gap < 0 ? "text-error" : "text-sourced"}>{signedPercent(gap)}</b>}
        </div>
        <p className="flex justify-between text-ink-2">
          {row.carriedAsOf ? "Close " + longDate(row.carriedAsOf) : "Market price"} <b className="text-ink">{perShare(price)}</b>
        </p>
      </div>
      <div className="method-bars">
        <h3>Valuation by method</h3>
        {methods.map(([label, amount]) => (
          <div key={label}>
            <div className="flex justify-between gap-2">
              {label === "DCF" ? "Discounted cash flow" : label}
              <b>{amount !== null && amount <= 0 ? "N/M" : perShare(amount)}</b>
            </div>
            <div className="method-track" aria-hidden>
              {amount !== null && amount > 0 && <div data-lead={method === label || undefined} style={{ width: position(amount) }} />}
              {price !== null && price > 0 && <i style={{ left: position(price) }} />}
            </div>
          </div>
        ))}
        {price !== null && price > 0 && <p className="text-note text-ink-2">Vertical marks show the market price.</p>}
      </div>
      {notice && (
        <div className="market-notice">
          <b className="text-warning">{row.carriedAsOf ? "Not updated" : row.state === "review" ? "Under review" : "Model note"}</b>
          <p className="mt-2 text-ink-2">{notice}</p>
        </div>
      )}
      <div className="market-actions">
        {locked && (
          <button type="button" className="market-release" onClick={onRelease}>
            Resume hover preview
          </button>
        )}
        {row.state !== "closed" && (
          <Link href={`/company/${ticker}`} prefetch={false}>
            Open valuation <ArrowRight aria-hidden size={19} />
          </Link>
        )}
        <button type="button" aria-pressed={picked} disabled={full && !picked} onClick={onCompare}>
          {picked ? "Remove from comparison" : "Compare"}
        </button>
        <button type="button" aria-pressed={pinned} onClick={onPin}>
          {pinned ? "Unfollow" : "Follow"}
        </button>
      </div>
    </aside>
  );
}
