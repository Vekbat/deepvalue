import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { displayCurrency, percent, perShare, plain, signedPercent } from "@/workspace/format";
import { UNITS_INCOME_LABEL } from "@/workspace/peerSources";
import { CASE_LABEL } from "@/workspace/tables/dcf";
import { useValuationLead, valuationCell } from "./useFootballField";

function useAnalysis() {
  const { results, comps, quote, lens } = useWorkspace();
  const active = useWorkspaceState((state) => state.inputs.activeCase);
  const subject = comps.subject;
  const lead = useValuationLead(active);
  const dcf = results.dcf[active];
  const years = dcf.projectedFinancials;
  const peer = lead.lead === "comps" ? comps.result.implied.find((r) => r.kind === lead.multiple)?.mid : undefined;
  const value = peer?.perShare ?? (lead.lead === "dcf" && years.length ? dcf.impliedSharePrice : null);
  const price = quote?.price;
  const gap = value !== null && Number.isFinite(value) && price && price > 0 ? value / price - 1 : null;
  const ebitda = years.reduce((sum, y) => sum + y.ebitda, 0);
  const capex = years.reduce((sum, y) => sum + y.capex, 0);
  const reinvestment = ebitda > 0 && Number.isFinite(capex) ? capex / ebitda : null;
  const method = lead.lead === "none" ? "Valuation unavailable" : lead.lead === "comps" ? (lead.multiple === "priceEarnings" ? "Peer P/E" : "Peer EV / EBITDA") : "Discounted cash flow";
  return {
    active,
    lead,
    method,
    peer,
    value,
    gap,
    dcf,
    years,
    reinvestment,
    quote,
    subject,
    review: lens?.review,
    reviewEdited: lens?.reviewEdited,
    shares: peer ? subject.dilutedShares : results.dcfAssumptions[active].dilutedShares,
  };
}

export function ValuationHero({ selectCell }: { selectCell: (id: string) => () => void }) {
  const { active, lead, method, peer, value, gap, dcf, years, reinvestment, quote, review, reviewEdited } = useAnalysis();
  const cell = value === null ? null : valuationCell(lead, active);
  return (
    <section className="valuation-hero">
      <h2 className="eyebrow">Implied share price {cell && <> / {method}</>}</h2>
      <div className="price-pair">
        {cell && value !== null && Number.isFinite(value) ? (
          <button type="button" onClick={selectCell(cell)} title="Show calculation source">
            {perShare(value)}
          </button>
        ) : (
          <strong>Unavailable</strong>
        )}
        {gap !== null && (
          <span>
            <b className={gap < 0 ? "text-error" : "text-sourced"}>{signedPercent(gap)}</b> vs. {perShare(quote?.price)}{" "}
            {quote?.manual ? "entered" : "market"}
          </span>
        )}
      </div>
      <p>
        {lead.notMeaningful ??
          (value === null ? (
            (lead.reason ?? "No meaningful share value is available.")
          ) : years.length && Number.isFinite(dcf.impliedSharePrice) ? (
            <>
              {peer && dcf.impliedSharePrice > 0 && (
                <>
                  The {CASE_LABEL[active].toLowerCase()} DCF implies {perShare(dcf.impliedSharePrice)} per share.{" "}
                </>
              )}
              {reinvestment !== null && <>Forecast capital spending totals {percent(reinvestment, 0)} of projected EBITDA.</>}
            </>
          ) : (
            "DCF projections unavailable."
          ))}
      </p>
      {review && (
        <details className="mt-2 text-warning">
          <summary className="cursor-pointer font-semibold">
            {reviewEdited ? "Current assumptions under review" : "Default assumptions under review"}
          </summary>
          <p className="mt-1 max-w-[80ch]">{review}</p>
        </details>
      )}
    </section>
  );
}

function Trend({ label, values, start, end }: { label: string; values: number[]; start: number; end: number }) {
  if (values.length < 2 || !values.every(Number.isFinite)) return null;
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const points = values.map((v, i) => ({
    x: 4 + (172 * i) / (values.length - 1),
    y: span ? 44 - (38 * (v - low)) / span : 25,
  }));
  return (
    <figure>
      <figcaption>
        {label} · {displayCurrency()} m
      </figcaption>
      <b>
        {plain(values[0])} → {plain(values.at(-1))}
      </b>
      <svg viewBox="0 0 180 50" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
        <polyline points={points.map(({ x, y }) => `${x},${y}`).join(" ")} />
        {points.map(({ x, y }) => (
          <circle key={x} cx={x} cy={y} r="3" fill="var(--paper)" />
        ))}
      </svg>
      <div className="flex justify-between">
        <span>{start}E</span>
        <span>{end}E</span>
      </div>
    </figure>
  );
}

export function ValuationAnalysis({ onOpen, compact = false }: { onOpen: (id: string) => void; compact?: boolean }) {
  const { active, peer, value, lead, subject, dcf, shares, years } = useAnalysis();
  const earnings = lead.multiple === "priceEarnings";
  const units = subject.unitsIncome;
  const estimatedShares = units && !units.unitsAlreadyIncluded && (peer || shares === units.shares / 1e6);
  const first = years[0];
  const last = years.at(-1);
  const mm = (amount: number | null, decimals = 0) => plain(amount === null ? null : amount / 1e6, decimals);
  const line = (label: string, figure: string, total = false) => (
    <div data-total={total || undefined}>
      <dt>{label}</dt>
      <dd>{figure}</dd>
    </div>
  );
  const cashChange = first && last ? last.ufcf - first.ufcf : null;
  const capexChange = first && last ? last.capex - first.capex : null;
  const movement = (amount: number) =>
    amount === 0 ? "is unchanged" : `${amount > 0 ? "rises" : "falls"} by ${displayCurrency()} ${plain(Math.abs(amount), 1)} million`;
  const calculation = value !== null && Number.isFinite(value) && (
    <div className="valuation-math">
      <p className="eyebrow">Calculation · {displayCurrency()} millions</p>
      <h3>Where {perShare(value)} comes from</h3>
      <dl>
        {peer ? (
          <>
            {!earnings && subject.ebitdaAfterStockComp != null && (
              <>
                {line("LTM EBITDA after stock compensation", mm(subject.ebitdaAfterStockComp))}
                {line("+ Stock-based compensation", subject.stockCompensation == null ? "Unavailable" : mm(Math.max(subject.stockCompensation, 0)))}
              </>
            )}
            {line(earnings ? (units ? UNITS_INCOME_LABEL : "LTM net income") : "LTM adjusted EBITDA", mm(earnings ? subject.netIncome : subject.ebitda))}
            {line(earnings ? "× Peer median P/E" : "× Peer median EV / EBITDA", plain(peer.multiple, 3) + "×")}
            {!earnings && (
              <>
                {line("Enterprise value", mm(peer.enterpriseValue), true)}
                {line("− Net debt and other claims", mm(subject.netDebtAndOtherClaims))}
              </>
            )}
            {line("Equity value", mm(peer.equityValue), true)}
          </>
        ) : (
          <>
            {line("PV of free cash flows", plain(dcf.sumPVUFCFs))}
            {line("+ PV of terminal value", plain(dcf.pvTerminalValue))}
            {line("Enterprise value", plain(dcf.enterpriseValue), true)}
            {line("− Net claims and adjustments", plain(dcf.enterpriseValue - dcf.equityValue))}
            {line("Equity value", plain(dcf.equityValue), true)}
          </>
        )}
        {line(estimatedShares ? "÷ Est. diluted shares (m)" : "÷ Diluted shares (millions)", peer ? mm(shares, 1) : plain(shares, 1))}
        {line("Implied share price", perShare(value), true)}
      </dl>
      <p className="text-note text-ink-2">Calculated at full precision</p>
    </div>
  );
  return (
    <aside className="valuation-analysis">
      {compact && calculation ? (
        <details>
          <summary className="cursor-pointer font-semibold">Show calculation</summary>
          {calculation}
        </details>
      ) : (
        calculation
      )}
      {first && last && years.length > 1 && (
        <div className="forecast-note">
          <p className="eyebrow">{CASE_LABEL[active]} case / model forecast</p>
          <h3>Capital spending and cash flow</h3>
          {cashChange !== null && capexChange !== null && Number.isFinite(cashChange) && Number.isFinite(capexChange) && (
            <p>
              From {first.year} to {last.year}, annual capital spending {movement(capexChange)} and unlevered free cash flow{" "}
              {movement(cashChange)}.
            </p>
          )}
          <div className="trend-pair">
            <Trend label="Capex" values={years.map((y) => y.capex)} start={first.year} end={last.year} />
            <Trend label="UFCF" values={years.map((y) => y.ufcf)} start={first.year} end={last.year} />
          </div>
        </div>
      )}
      <div className="mt-5 flex flex-wrap justify-between gap-3 font-semibold text-claret">
        <button type="button" onClick={() => onOpen("dcf")}>
          Inspect DCF →
        </button>
        <button type="button" onClick={() => onOpen("memo")}>
          Open memo →
        </button>
      </div>
    </aside>
  );
}
