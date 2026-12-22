import { usePageRequest } from "@/components/ui/usePageRequest";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, ExternalLink, Star } from "lucide-react";
import type { Research } from "./data";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { metricPeriodEnd, metrics, METRIC_INFO, units, type ScreenRow, type Metric } from "./catalog";
import type { OpenEvidence, SavedCase } from "./preferences";
import { Attribution } from "./Attribution";
import { dollarsAsMillions, longDate, signedPercent } from "@/workspace/format";
import { reviewSummary } from "./reviewSummary";
import { carriedAsOf, carriedFrom, carryReasonKey, carryReasonText, containmentKey, containmentText, filingLabel, filingLink, heldValuation, holdExpiry, holdLead, modelChecks, pendingReleases, releaseNote, rowHold, type FilingHold, type FilingRegister } from "@/data/universe/filingHolds";
import {
  comparisonText,
  finite,
  headlineMethod,
  loadDetails,
  peerIssue,
  peerName,
  positive,
  specialistSummary,
  staleSnapshot,
  suggestedOmission,
  usd,
  type PeerGroup,
  type PeerSet,
} from "./inspectorView";
import "./inspector.css";
import { Source, MetricSources } from "./MetricSources";
const mm = (n: number | null) => dollarsAsMillions(n, 1);
const multiple = (n: number | null | undefined) => (finite(n) ? n.toFixed(2) + "×" : "—");
function History({ d, filingsFirst }: { d: Research; filingsFirst: boolean }) {
  const [field, setField] = useState<"revenue" | "ocf" | "capex">("revenue");
  const values = d.history.map((s) => s[field]?.value ?? null);
  const peak = Math.max(1, ...values.map((v) => (v === null ? 0 : Math.abs(v))));
  const prior = d.history.at(-2),
    last = d.history.at(-1);
  const sum = (s: typeof last) => (s?.ocf && s.capex ? s.ocf.value + s.capex.value : null);
  const start = sum(prior),
    end = sum(last);
  const filings = (
    <details open={filingsFirst}>
      <summary>Filing history · {d.docs.length}</summary>
      {!d.docs.length && <p>No saved filings available.</p>}
      {d.docs.map((f) => (
        <p key={f.accession}>
          <a target="_blank" rel="noreferrer" href={f.url}>
            {f.form} · {f.filed} <ExternalLink size={12} />
          </a>
        </p>
      ))}
    </details>
  );
  return (
    <>
      {filingsFirst && filings}
      <div className="dv-row">
        <h3>Fiscal history</h3>
        <small>{d.currency} m</small>
      </div>
      <div className="dv-buttons">
        {(["revenue", "ocf", "capex"] as const).map((key, i) => (
          <button key={key} aria-pressed={field === key} onClick={() => setField(key)}>
            {["Sales", "Operating CF", "Capex"][i]}
          </button>
        ))}
      </div>
      <div className="dv-chart">
        {!d.history.length && <p>No fiscal history available.</p>}
        {d.history.map((s, i) => (
          <div key={s.date} className="dv-bar">
            <small>{s.fiscalYear ?? s.date.slice(0, 4)}</small>
            <span>
              {values[i] !== null && (
                <i
                  style={{
                    width: (Math.abs(values[i]!) / peak) * 100 + "%",
                    background: values[i]! < 0 ? "var(--salmon)" : "var(--mint)",
                  }}
                />
              )}
            </span>
            <b>{mm(values[i])}</b>
          </div>
        ))}
      </div>
      {end !== null && start !== null && (
        <p>
          Free cash flow moved from {mm(start)}m to {mm(end)}m using operating cash flow plus signed capex.
        </p>
      )}
      {prior?.ocf?.source.kind === "reported" &&
        last?.ocf?.source.kind === "reported" &&
        prior.ocf.source.tag !== last.ocf.source.tag && (
          <p className="dv-warn">
            Operating cash flow tag changed from {prior.ocf.source.tag} to {last.ocf.source.tag}. Check
            comparability.
          </p>
        )}
      {d.balanceNote && (
        <p className="dv-warn">
          {d.balanceNote.note}{" "}
          <a href={d.balanceNote.url} target="_blank" rel="noreferrer">
            10-Q · Balance sheet ↗
          </a>
        </p>
      )}
      {d.cash && (
        <details>
          <summary>Reconcile cash · {d.cash.date}</summary>
          <p>USD m · {d.cash.continuing ? "Continuing operations included" : "Saved activities"}</p>
          <div className="dv-row">
            <span>Operating + investing + financing</span>
            <b>{d.cash.total.toFixed(3)}</b>
          </div>
          {d.cash.ref && (
            <>
              {d.cash.ref.exchange !== undefined && (
                <div className="dv-row">
                  <span>Exchange effects</span>
                  <b>{d.cash.ref.exchange.toFixed(3)}</b>
                </div>
              )}
              {d.cash.ref.discontinued && (
                <div className="dv-row">
                  <span>Discontinued operations</span>
                  <b>{d.cash.ref.discontinued.reduce((a, b) => a + b, 0).toFixed(3)}</b>
                </div>
              )}
            </>
          )}
          <div className="dv-row">
            <span>Reported change</span>
            <b>{d.cash.net.toFixed(3)}</b>
          </div>
          <p>
            {Math.abs(d.cash.residual) < 1e-6
              ? "Reconciled to $1."
              : "Unexplained difference · " + d.cash.residual.toFixed(3) + "m. Review FX and operating scope."}
          </p>
          {d.cash.ref && (
            <a href={d.cash.ref.url} target="_blank" rel="noreferrer">
              10-K · Statement of cash flows ↗
            </a>
          )}
        </details>
      )}
      <details>
        <summary>Annual sources</summary>
        {d.history.map((s) => (
          <p key={s.date}>
            {s.date} · <Source d={d} v={s[field]} />
          </p>
        ))}
      </details>
      {!filingsFirst && filings}
    </>
  );
}

type Figure = "price" | "dcf" | "peers" | "peerTest" | "headline" | "selected";
type ShowEvidence = (figure: Figure) => void;

function Estimate({
  label,
  value,
  close,
  method,
  explain,
}: {
  label: string;
  value: number | null;
  close: number | null;
  method: "dcf" | "peers";
  explain: ShowEvidence;
}) {
  const gap = positive(close) && finite(value) ? value / close - 1 : null;
  const offset = gap == null ? null : Math.min(1, Math.max(-1, gap)) * 50;
  return (
    <button className={"dv-method dv-method-" + method} onClick={() => explain(method)}>
      <span className="dv-estimate-label">
        <i aria-hidden="true" />
        {label}
      </span>
      <span className="dv-method-amount">
        <b>{finite(value) ? usd(value) : "Unavailable"}</b>
        {gap != null && (
          <small>
            {signedPercent(gap)}
            {Math.abs(gap) > 1 && " · capped"}
          </small>
        )}
      </span>
      <span className="dv-method-line" aria-hidden="true">
        {offset != null && (
          <>
            <span style={{ left: Math.min(50, 50 + offset) + "%", width: Math.abs(offset) + "%" }} />
            <i style={{ left: 50 + offset + "%" }} />
          </>
        )}
      </span>
    </button>
  );
}

/** Every filing a hold waits on, each a link to its SEC index: the note's bare addresses are never shown as text. */
function HeldFilings({ hold }: { hold: FilingHold }) {
  const checks = modelChecks(hold);
  const from = carriedFrom(hold);
  return (
    <>
      <p>{from && carriedAsOf(from) + " "}{heldValuation(hold.held)}{hold.events.length > 0 && " Awaiting SEC review:"}</p>
      {hold.carry && (
        <ul className="dv-held-filings" data-carried-reasons>
          {hold.carry.reasons.map((reason) => (
            <li key={carryReasonKey(reason)}>{carryReasonText(reason)}</li>
          ))}
        </ul>
      )}
      {hold.events.length > 0 && (
        <ul className="dv-held-filings">
          {hold.events.map(({ symbol, event }) => (
            <li key={symbol + event.accession}>
              <a href={filingLink(event)} rel="noopener noreferrer" target="_blank">
                {filingLabel(event)} <ExternalLink aria-hidden="true" size={11} />
              </a>
            </li>
          ))}
        </ul>
      )}
      {checks.length > 0 && (
        <>
          <p>The weekly model review withheld it:</p>
          <ul className="dv-held-filings" data-contained-reasons>
            {checks.map((check) => (
              <li key={containmentKey(check)}>{containmentText(check)}</li>
            ))}
          </ul>
        </>
      )}
      <p>{holdExpiry(hold)}</p>
    </>
  );
}

function SavedComparison({ row, explain, register }: { row: ScreenRow; explain: ShowEvidence; register?: FilingRegister }) {
  const valuation = row.valuation;
  const withheld = row.note?.startsWith("Valuation withheld");
  const warning = reviewSummary(row, register);
  const close = positive(row.price) ? usd(row.price) : "Unavailable";
  // A carried row's close is its last good release's (scripts/refresh/carried.ts): dated, never "saved" as this week's.
  const closeLabel = row.carriedAsOf ? "Close " + longDate(row.carriedAsOf) : "Saved close";
  // The row's own filing facts are the statement basis (src/terminal/facts.ts), as on the company page.
  const basis = { form: null, accession: row.accession, filed: row.latestFiled, period: row.periodEnd, covers: row.covers };
  // Only a row the release masked shows a hold, and only the one its note cites (rowHold).
  const hold = rowHold(row, register);
  const releases = hold ? [] : pendingReleases(row.ticker, basis, register);
  return (
    <section className="dv-saved-comparison" aria-label="Saved base case">
      {valuation && !withheld ? (
        <>
          <p className="dv-comparison-text">{comparisonText(row, valuation.evEbitda)}</p>
          <div className="dv-base-chart">
            <button className="dv-saved-close" onClick={() => explain("price")}>
              <span aria-hidden="true">−100%</span>
              <span>
                {closeLabel} · USD/share<b>{close}</b>
              </span>
              <span aria-hidden="true">+100%</span>
            </button>
            <Estimate label="Cash flows" value={valuation.dcf} close={row.price} method="dcf" explain={explain} />
            <Estimate
              label="Peers"
              value={valuation.evEbitda}
              close={row.price}
              method="peers"
              explain={explain}
            />
          </div>
          {row.method === "Peer P/E" && (
            <button className="dv-single-value" onClick={() => explain("headline")}>
              <span>Headline · Peer P/E</span>
              <b>{usd(row.value)}</b>
            </button>
          )}
          {row.state === "lens" && <p>{row.note}</p>}
        </>
      ) : (
        <>
          {!withheld && (
            <p className="dv-comparison-text">{row.state === "closed" ? row.note : specialistSummary(row)}</p>
          )}
          <button className="dv-single-value" onClick={() => explain("price")}>
            <span>{closeLabel} · USD/share</span>
            <b>{close}</b>
          </button>
          {!withheld && row.state !== "closed" && (
            <button className="dv-single-value" onClick={() => explain("headline")}>
              <span>{headlineMethod(row)}</span>
              <b>{finite(row.value) ? usd(row.value) : "Unavailable"}</b>
            </button>
          )}
        </>
      )}
      {warning && (
        <details className="dv-issuer-warning">
          <summary>{warning}</summary>
          {hold ? (
            <HeldFilings hold={hold} />
          ) : (
            <p>{valuation?.review ?? row.note ?? "No further explanation is available."}</p>
          )}
        </details>
      )}
      {releases.map((release) => (
        <p className="dv-release-note" key={release.symbol + release.event.accession} data-filed-release={row.ticker}>
          {releaseNote(release, basis)}{" "}
          <a href={filingLink(release.event)} rel="noopener noreferrer" target="_blank">
            SEC filing <ExternalLink aria-hidden="true" size={11} />
          </a>
        </p>
      ))}
    </section>
  );
}

function PeerTest({
  row,
  group,
  selected,
  names,
  choose,
  explain,
}: {
  row: ScreenRow;
  group: PeerGroup;
  selected: PeerSet;
  names: Record<string, string>;
  choose: (symbol: string | null) => void;
  explain: ShowEvidence;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const base = group.sets.find((s) => s.excluded === null);
  const { excluded, multiple: median, price } = selected;
  const issue = peerIssue(selected, group.bridge);
  const hint = suggestedOmission(row, group);
  const name = excluded ? peerName(excluded, names) : null;
  return (
    <section className="dv-peer-test" aria-label="Test peers">
      <div className="dv-row">
        <h3>What if you leave out one peer?</h3>
        {excluded && (
          <button
            className="dv-reset-peer"
            aria-label="Reset peer test"
            onClick={() => {
              choose(null);
              select.current?.focus({ preventScroll: true });
            }}
          >
            Reset
          </button>
        )}
      </div>
      <div className="dv-peer-control">
        <select
          ref={select}
          aria-label="Omit one peer"
          disabled={group.sets.length <= 1}
          value={excluded ?? ""}
          onChange={(e) => choose(e.target.value || null)}
        >
          {group.sets.map((s) => {
            const label = s.excluded && peerName(s.excluded, names);
            const count = s.n + (s.n === 1 ? " peer" : " peers");
            return (
              <option key={s.excluded ?? "base"} value={s.excluded ?? ""}>
                {s.excluded
                  ? "Without " + label + (label === s.excluded ? "" : " (" + s.excluded + ")") + " · " + count
                  : count + " · base case"}
              </option>
            );
          })}
        </select>
        <ChevronDown aria-hidden="true" size={16} />
      </div>
      <div className="dv-peer-result" role="status" aria-atomic="true">
        {issue ? (
          <p>{issue}</p>
        ) : (
          <>
            <button className="dv-peer-total" onClick={() => explain(excluded ? "peerTest" : "peers")}>
              <span>
                <span>
                  {excluded && base && positive(base.multiple) && <>{multiple(base.multiple)} → </>}
                  {multiple(median)}
                </span>{" "}
                <span>median EV / EBITDA</span>
              </span>
              <strong>{usd(price)}</strong>
            </button>
            <p>
              {name ? (
                <>
                  {comparisonText(row, price, name)}{" "}
                  {base && selected.n === base.n && "The omitted company was already outside the eligible set. "}
                  {base && !peerIssue(base, group.bridge) && <>Base peer value {usd(base.price)}.</>}
                </>
              ) : hint ? (
                <>Try removing {peerName(hint, names)}. Does the comparison change?</>
              ) : (
                <>The saved base stays fixed. A test requires at least three eligible peers after the omission.</>
              )}
            </p>
          </>
        )}
      </div>
    </section>
  );
}

function EquityBridge({ group, selected }: { group: PeerGroup; selected: PeerSet }) {
  const { ebitda, netDebtAndOtherClaims, dilutedShares } = group.bridge;
  const issue = peerIssue(selected, group.bridge);
  if (issue || !finite(netDebtAndOtherClaims) || !positive(selected.multiple)) return <p>{issue}</p>;
  return (
    <p>
      {selected.excluded ? "Without " + selected.excluded : "Base case"} · {selected.n} eligible peers. Multiply{" "}
      {selected.multiple.toFixed(4)}× by {mm(ebitda)}m adjusted trailing EBITDA,{" "}
      {netDebtAndOtherClaims < 0 ? "add" : "subtract"} {mm(Math.abs(netDebtAndOtherClaims))}m{" "}
      {netDebtAndOtherClaims < 0 ? "net assets" : "net claims"}, then divide by{" "}
      {dollarsAsMillions(dilutedShares, 6)}m {group.shareEstimate ? "estimated diluted shares" : "diluted shares"} for {usd(selected.price)} per share. USD millions. The
      model uses unrounded figures.{group.shareEstimate && " " + group.shareEstimate}
    </p>
  );
}

function PeerDetails({ group, close, selected }: { group: PeerGroup; close: number | null; selected: PeerSet }) {
  return (
    <>
      <h3>Peer sensitivity</h3>
      <p>Median EV / EBITDA · USD/share. Each row omits one peer from the saved base.</p>
      <div className="dv-peer-table">
        <table aria-label="Peer omission results">
          <thead>
            <tr>
              <th>Omit</th>
              <th>Peers</th>
              <th>Median</th>
              <th>Per share</th>
            </tr>
          </thead>
          <tbody>
            {group.sets.map((s) => {
              const issue = peerIssue(s, group.bridge);
              return (
                <tr key={s.excluded ?? "base"} aria-current={s === selected ? "true" : undefined}>
                  <th scope="row">{s.excluded ?? "Base"}</th>
                  <td>{s.n}</td>
                  <td>{issue ? "—" : multiple(s.multiple)}</td>
                  <td>{issue ? "—" : usd(s.price)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p>At least three eligible peers are required. A dash indicates an unavailable estimate.</p>
      <details>
        <summary>Quartiles &amp; differences from close</summary>
        {group.sets.map((s) => (
          <p key={s.excluded ?? "base"}>
            {s.excluded ? "Without " + s.excluded : "Base"} · {multiple(s.q1)} – {multiple(s.q3)} ·{" "}
            {positive(close) && finite(s.price) && !peerIssue(s, group.bridge)
              ? signedPercent(s.price / close - 1)
              : "—"}
          </p>
        ))}
      </details>
      <details>
        <summary>Equity bridge</summary>
        <EquityBridge group={group} selected={selected} />
      </details>
      {group.note && <p>{group.note}</p>}
    </>
  );
}

function Basis({ row, detail }: { row: ScreenRow; detail: Research }) {
  const annual = detail.history.at(-1);
  return (
    <details>
      <summary>Capitalization &amp; reporting basis</summary>
      <p>
        {[detail.industry, detail.exchange, "SEC business address " + (row.country ?? "unavailable")]
          .filter(Boolean)
          .join(" · ")}
      </p>
      <p>Financials retrieved {detail.retrievedAt?.slice(0, 10) ?? "date unavailable"} · USD millions</p>
      <div className="dv-row">
        <span>Market capitalization</span>
        <b>{mm(row.marketCap)}</b>
      </div>
      {row.kind === "operating" && (
        <>
          <div className="dv-row">
            <span>Enterprise value</span>
            <b>{mm(row.enterprise)}</b>
          </div>
          <div className="dv-row">
            <span>Unadjusted FY{annual?.fiscalYear} EBITDA</span>
            <b>{mm(annual?.ebitda?.value ?? null)}</b>
          </div>
          <div className="dv-row">
            <span>Adjusted {detail.period ?? "trailing"} EBITDA</span>
            <b>{mm(row.ebitda)}</b>
          </div>
          <p>
            Fiscal-year EBITDA uses operating income plus depreciation and amortization. The trailing basis can
            differ by date and one-time adjustments. Dashes indicate unavailable or inapplicable inputs.
          </p>
          {annual && (
            <>
              <p>
                {annual.date} · Operating income · <Source d={detail} v={annual.operatingIncome} />
              </p>
              <p>
                {annual.date} · Depreciation and amortization · <Source d={detail} v={annual.da} />
              </p>
            </>
          )}
        </>
      )}
    </details>
  );
}

function Evidence({
  row,
  field,
  date,
  detail,
  quoteSource,
  version,
  figure,
  selected,
  register,
}: {
  row: ScreenRow;
  field: Metric;
  date: string | null;
  detail: Research | null;
  quoteSource: string;
  version: string;
  figure: Figure;
  selected?: PeerSet;
  register?: FilingRegister;
}) {
  const base = detail?.peers?.sets.find((set) => set.excluded === null);
  const metric = metrics.find((m) => m.field === field);
  const period = metric?.periods[0];
  // The monitor formats market capitalization in billions. Export and rule inputs use millions.
  const displayUnit = field === "marketCap" ? "USD billions" : units(field);
  const end = metricPeriodEnd(row, field, date);
  const valuation = row.valuation;
  const supported = valuation && !row.note?.startsWith("Valuation withheld");
  const hold = rowHold(row, register);
  return (
    <>
      <p className={figure === "price" ? "dv-evidence-focus" : undefined}>
        {row.ticker} ·{" "}
        {figure === "price" && (
          <>
            <b>{usd(row.price)}</b> ·{" "}
          </>
        )}
        {quoteSource} · {(row.carriedAsOf ?? date) ? longDate((row.carriedAsOf ?? date)!) : "Date unavailable"} close · USD/share
      </p>
      {figure === "selected" && field !== "price" && (
        <div className="dv-evidence-focus">
          <div className="dv-row">
            <span>{METRIC_INFO[field].label}</span>
            <b>{finite(row[field]) ? METRIC_INFO[field].format(row[field]) : "Unavailable"}</b>
          </div>
          <p>
            {metric?.formula} · {displayUnit} · {period}
            {period === "LTM" && detail?.period && " · " + detail.period}
            {period !== "CLOSE" && " · SEC EDGAR · " + (end ?? "Period unavailable")}
          </p>
          <MetricSources row={row} field={field} detail={detail} />
        </div>
      )}
      <div className={figure === "headline" ? "dv-evidence-focus" : undefined}>
        <div className="dv-row">
          <span>Headline · {headlineMethod(row)}</span>
          <b>{finite(row.value) ? usd(row.value) : "Unavailable"}</b>
        </div>
        {finite(row.gap) && <p>Headline ÷ close − 1 · {signedPercent(row.gap)}</p>}
        {supported && (
          <>
            <p className={figure === "dcf" ? "dv-evidence-focus" : undefined}>
              Discounted cash flow (DCF) converts forecasts of future cash into a value today.{" "}
              {finite(valuation.dcf) ? (
                <>The saved estimate is {usd(valuation.dcf)} per share. The peer test keeps this estimate fixed.</>
              ) : (
                "No cash flow estimate is available."
              )}
            </p>
            <div className={figure === "peers" ? "dv-evidence-focus" : undefined}>
              <p>
                Peers use the median ratio of enterprise value to earnings before interest, taxes, depreciation and
                amortization (EV / EBITDA) for similar companies.
              </p>
              {detail?.peers && base && <EquityBridge group={detail.peers} selected={base} />}
            </div>
            {detail?.peers && selected?.excluded && (
              <div className={figure === "peerTest" ? "dv-evidence-focus" : undefined}>
                <EquityBridge group={detail.peers} selected={selected} />
              </div>
            )}
            <p>
              Base peer P/E estimate · {usd(valuation.priceEarnings)} per share.
              {finite(row.dispersion) && (
                <>
                  {" "}
                  The absolute difference between DCF and peer EV / EBITDA divided by the close is{" "}
                  {(row.dispersion * 100).toFixed(1)}%.
                </>
              )}
            </p>
          </>
        )}
      </div>
      {row.state === "review" &&
        (hold ? (
          <div className="dv-warn">
            <p>{holdLead(hold, register?.asOf)}</p>
            <HeldFilings hold={hold} />
          </div>
        ) : (
          <p className="dv-warn">{valuation?.review ?? row.note}</p>
        ))}
      <p>
        DeepValue · Saved model inputs · {version}. SEC filings · {row.periodEnd ?? "Period unavailable"} · CIK{" "}
        {detail?.cik || row.cik || "unavailable"}
      </p>
      {detail && <Basis row={row} detail={detail} />}
      {row.state !== "closed" && (
        <Link prefetch={false} href={"/company/" + row.ticker + "?view=financials"}>
          Trace statement lines ↗
        </Link>
      )}
    </>
  );
}

type InspectorProps = {
  row: ScreenRow;
  filingsTrace: number;
  trace: number;
  cases: SavedCase[];
  saveCase: (c: SavedCase) => void;
  version: string;
  star: boolean;
  toggle: () => void;
  field: OpenEvidence["field"];
  openEvidence?: Ref<() => OpenEvidence | undefined>;
  restoredPeer?: string;
  date: string | null;
  names: Record<string, string>;
  /** The register the row was published with, when not the saved release's (an offline check of another register). */
  register?: FilingRegister;
};

export function Inspector(props: InspectorProps) {
  // Loading a different snapshot or company also clears local peer and DCF tests before the next paint.
  return <Issuer key={props.row.ticker + ":" + props.version} {...props} />;
}

function Issuer({
  row,
  filingsTrace,
  trace,
  cases,
  saveCase,
  version,
  star,
  toggle,
  field: requested,
  openEvidence,
  restoredPeer,
  date,
  names,
  register,
}: InspectorProps) {
  const isFigure =
    requested === "dcf" || requested === "peers" || requested === "headline" || requested === "peerTest";
  const field = isFigure ? "price" : requested;
  const [detail, update] = useState<Research | null>(null);
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  const [panel, show] = useState(filingsTrace ? "Filings" : "Overview");
  const [excluded, omit] = useState<string | null>(null);
  const [scenario, setScenario] = useState("");
  const [figure, inspect] = useState<Figure>("selected");
  const evidence = useRef<HTMLDetailsElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const ticker = row.ticker;
  const closeDate = detail?.priceDate ?? date;
  const quoteSource =
    detail?.priceSource ??
    (!detail && !error && row.state !== "closed" ? "Loading quote source…" : "Quote source unavailable");
  const group = detail?.peers;
  const selected = group?.sets.find((s) => s.excluded === excluded);
  const peerLabel =
    excluded && selected && group
      ? "Without " + excluded + " · " + (peerIssue(selected, group.bridge) ? "Unavailable" : usd(selected.price))
      : "";
  const canStress = row.kind === "operating" && finite(row.valuation?.dcf) && detail?.currency === "USD";
  const caseLabel =
    panel === "Overview" && scenario
      ? [scenario, peerLabel].filter(Boolean).join(" / ")
      : peerLabel || (row.method ? "Base · " + row.method : headlineMethod(row));

  // The visitor can switch from a table metric to another estimate inside this inspector.
  useImperativeHandle(
    openEvidence,
    () => () => {
      if (!evidence.current?.open) return;
      if (figure === "peerTest")
        return selected?.excluded
          ? { ticker, field: "peerTest", omitted: selected.excluded }
          : { ticker, field: "peers" };
      return { ticker, field: figure === "selected" ? field : figure };
    },
    [field, figure, selected, ticker],
  );

  function explain(next: Figure) {
    inspect(next);
    const target = evidence.current;
    if (!target) return;
    target.open = true;
    const summary = target.querySelector("summary");
    summary?.focus({ preventScroll: true });
    summary?.scrollIntoView({ block: "start" });
  }

  // The pinned name and case can wrap at different widths and text sizes.
  useLayoutEffect(() => {
    const node = pin.current;
    if (!node) return;
    const measure = () =>
      node.parentElement?.style.setProperty(
        "--issuer-offset",
        Math.ceil(node.getBoundingClientRect().height) + "px",
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Follow repeated filings commands without throwing away an in-progress scenario.
  useEffect(() => {
    if (!filingsTrace || !detail) return;
    queueMicrotask(() => {
      show("Filings");
      tabs.current?.querySelector<HTMLButtonElement>("button:last-child")?.focus({ preventScroll: true });
      tabs.current?.scrollIntoView({ block: "start" });
    });
  }, [filingsTrace, detail]);

  useEffect(() => {
    if (trace > 0) {
      const target = evidence.current;
      if (!target) return;
      target.open = true;
      queueMicrotask(() => {
        show("Overview");
        if (requested === "peerTest" && restoredPeer) omit(restoredPeer);
        inspect(isFigure || requested === "price" ? requested : "selected");
        const summary = target.querySelector("summary");
        summary?.focus({ preventScroll: true });
        summary?.scrollIntoView({ block: "start" });
      });
    }
  }, [trace, requested, isFigure, restoredPeer]);

  useEffect(() => {
    if (detail && panel !== "Overview") tabs.current?.scrollIntoView({ block: "start" });
  }, [detail, panel]);

  useEffect(() => {
    // A rotation moves the tabs when the overview changes from one column to two.
    const tabsNode = tabs.current;
    if (!tabsNode) return;
    let width = tabsNode.clientWidth;
    const observer = new ResizeObserver(() => {
      // Tapping a tab in iOS Safari does not give the button keyboard focus.
      if (tabsNode.clientWidth === width) return;
      width = tabsNode.clientWidth;
      if (panel === "Peers" && !document.activeElement?.matches("input,select,textarea")) {
        tabsNode.scrollIntoView({ block: "start" });
      } else if (tabsNode.contains(document.activeElement)) {
        tabsNode.scrollIntoView({ block: "nearest" });
      }
    });
    observer.observe(tabsNode);
    return () => observer.disconnect();
  }, [detail, panel]);

  usePageRequest(useCallback((signal: AbortSignal) => {
    if (row.state === "closed") return;
    return loadDetails(ticker, version, signal)
      .then((saved) => {
        if (!signal.aborted) update(saved);
      })
      .catch((e) => {
        if (!signal.aborted)
          setError(
            e.message === staleSnapshot ? staleSnapshot : "Could not load verified details for " + ticker + ".",
          );
      });
  }, [ticker, version, row.state]), attempt);

  return (
    <aside className="dv-side" aria-label={row.name + " company inspector"}>
      <div className="dv-inspector-pin" ref={pin}>
        <div className="dv-name">
          <CompanyLogo ticker={ticker} name={row.name} className="size-9" />
          <div>
            <h2>{row.name}</h2>
            <small>
              {ticker} <span>/</span> {row.group ?? row.sector}
            </small>
          </div>
        </div>
        <div className="dv-case-line">
          <b>{caseLabel}</b>
          <span>{closeDate ? longDate(closeDate) : "Date unavailable"} · USD/share</span>
        </div>
        <button aria-pressed={star} aria-label={star ? "Remove from starred" : "Star company"} onClick={toggle}>
          <Star size={17} fill={star ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="dv-inspector-main">
        <SavedComparison row={row} explain={explain} register={register} />
        <div>
          {!detail &&
            row.state !== "closed" &&
            (error ? (
              <div className="dv-detail-error">
                <p role="alert">{error}</p>
                <button
                  onClick={() => {
                    if (error === staleSnapshot) window.location.reload();
                    else {
                      setError("");
                      retry((i) => i + 1);
                    }
                  }}
                >
                  {error === staleSnapshot ? "Reload Terminal" : "Retry"}
                </button>
              </div>
            ) : (
              <p role="status">Reading saved filings…</p>
            ))}
          {group && excluded && !selected && (
            <div className="dv-detail-error">
              <p role="status">This peer test is unavailable for the saved company.</p>
              <button
                onClick={() => {
                  omit(null);
                  inspect("peers");
                }}
              >
                Reset peer test
              </button>
            </div>
          )}
          {group && selected && (
            <PeerTest row={row} group={group} selected={selected} names={names} choose={omit} explain={explain} />
          )}
          {detail && !group && row.kind === "operating" && !row.note?.startsWith("Valuation withheld") && (
            // A carried row's peer value is its last good release's; the peer test is not rebuilt on this week's peers.
            <p>{row.carriedAsOf ? "The peer test is not rebuilt while " + row.ticker + " is not updated: the peer value above is the one published " + longDate(row.carriedAsOf) + "." : "No saved peer set is available."}</p>
          )}
          <details className="dv-issuer-evidence" ref={evidence}>
            <summary>
              <span>See evidence</span>
              <small>
                {figure === "selected" && field !== "price"
                  ? METRIC_INFO[field].short + " · " + METRIC_INFO[field].format(row[field])
                  : figure === "dcf"
                    ? "Cash flows"
                    : figure === "peerTest" && selected?.excluded
                      ? "Without " + selected.excluded
                      : figure === "peers" || figure === "peerTest"
                        ? "Saved peers"
                        : figure === "headline"
                          ? headlineMethod(row)
                          : figure === "price" || trace > 0
                            ? "Saved close"
                            : "Methods & sources"}
              </small>
            </summary>
            <Evidence
              row={row}
              field={field}
              date={closeDate}
              detail={detail}
              quoteSource={quoteSource}
              version={version}
              figure={figure}
              selected={selected}
              register={register}
            />
          </details>
          {row.state !== "closed" && (
            <>
              <p className="dv-issuer-sources">
                {quoteSource} · {closeDate ? longDate(closeDate) : "Undated"} close
                <br />
                SEC filings · Period ended {row.periodEnd ?? "unavailable"}
              </p>
              <div className="dv-model-links">
                <Link prefetch={false} href={"/company/" + ticker}>
                  Open company model <ArrowUpRight size={14} />
                </Link>
                <Link prefetch={false} href={"/company/" + ticker + "?view=memo"}>
                  Open sourced memo <ArrowUpRight size={14} />
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
      {detail && (
        <div className="dv-issuer-panel">
          <div className="dv-buttons dv-issuer-tabs" ref={tabs}>
            {(group ? ["Overview", "Peers", "Filings"] : ["Overview", "Filings"]).map((x) => (
              <button key={x} aria-pressed={x === panel} onClick={() => show(x)}>
                {x}
              </button>
            ))}
          </div>
          {canStress && (
            <div hidden={panel !== "Overview"}>
              <Attribution
                ticker={ticker}
                version={version}
                cases={cases}
                saveCase={saveCase}
                onCase={setScenario}
              />
            </div>
          )}
          {panel === "Peers" && group && selected ? (
            <PeerDetails group={group} close={row.price} selected={selected} />
          ) : (
            <History d={detail} filingsFirst={panel === "Filings"} />
          )}
        </div>
      )}
    </aside>
  );
}
