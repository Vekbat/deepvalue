import { useEffect, useRef, useState } from "react";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import type { LibraryDeal } from "@/data/precedents/types";
import { dealMultiples, ebitdaNotMeaningful, MINIMUM_DEALS, NM_EBITDA_MULTIPLE } from "@/engines/precedents/engine";
import { longDate } from "@/workspace/format";
import { Sheet } from "./Navigation";
import { outcomes } from "./outcomes";
import {
  byStatus,
  classify,
  cohort,
  dealWorkbook,
  multipleReason,
  premiumReason,
  defaultDealFilter,
  matchDeals,
  readDealGroups,
  statuses,
  updateDealGroups,
  type DealGroup,
  type Status,
} from "./dealBook";
import { Download, SlidersHorizontal } from "lucide-react";
import { downloadWorkbook } from "./download";
import "./deals.css";

const all = PRECEDENT_LIBRARY.deals;
const industries = Array.from(new Set(all.map((d) => d.industryGroup))).sort();
const offices = Array.from(new Set(all.flatMap((d) => outcomes[d.id]?.office ?? []))).sort();
const buyers = Array.from(new Set(all.map(classify))).sort();
const number = (v: number | null, minimumFractionDigits = 0) =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-US", { minimumFractionDigits, maximumFractionDigits: 4 });
const turn = (v: number | null) => (v == null ? "—" : v.toFixed(2) + "x");

const countLabel = (value: number, word: string) => value + " " + word + (value === 1 ? "" : "s");
const pct = (v: number | null) => (v == null ? "—" : (100 * v).toFixed(2) + "%");
type Sample = ReturnType<typeof cohort>;

function usd(value: number | null, unit: "m" | "/share" = "m") {
  if (value == null || !Number.isFinite(value)) return "—";
  return (value < 0 ? "−$" : "$") + number(Math.abs(value), unit === "/share" ? 2 : 0) + unit;
}

function claimsAdjustment(value: number | null) {
  if (value == null || !Number.isFinite(value)) return "Net debt and other claims are unavailable.";
  if (value < 0) return `Net cash after other claims reduces enterprise value by ${usd(-value)}.`;
  if (value === 0) return "Net debt and other claims total $0m.";
  return `Net debt and other claims add ${usd(value)}.`;
}

function multiple(s: Sample) {
  return (s.multiple.median == null ? "Insufficient" : turn(s.multiple.median)) + " (" + s.multiple.usable + ")";
}

function PremiumPlot({ sample, low, high }: { sample: Sample; low: number; high: number }) {
  const x = (value: number) => (high === low ? 50 : (100 * (value - low)) / (high - low)) + "%";
  return (
    <span className="deal-plot" aria-hidden="true">
      {sample.deals.map(
        (d) => d.premium != null && <span key={d.id} className="deal-observation" style={{ left: x(d.premium) }} />,
      )}
      {sample.premium.median != null && <span className="deal-median" style={{ left: x(sample.premium.median) }} />}
    </span>
  );
}

function Movement({ announced, completed }: { announced: Sample; completed: Sample }) {
  const a = announced.premium.median,
    b = completed.premium.median;
  if (!announced.deals.length) return <>No announcements match these filters.</>;
  if (a == null || b == null) return <>Each median needs at least {MINIMUM_DEALS} usable observations.</>;
  if (a === b) return <>The median premium is unchanged for verified completions.</>;
  return (
    <>
      The median premium {b > a ? "rises" : "falls"} by{" "}
      <strong>{Math.abs(100 * (b - a)).toFixed(2)} percentage points</strong> for verified completions.
    </>
  );
}

function OutcomeLink({ d }: { d: LibraryDeal }) {
  const event = outcomes[d.id];
  if (!event) return <span className="deal-warning">Unverified</span>;
  return (
    <a
      href={event.source}
      target="_blank"
      rel="noreferrer"
      className={event.status === "Completed" ? "deal-closed" : "deal-warning"}
    >
      {event.status} · {event.reported ? "by " : ""}
      {event.date} ↗
    </a>
  );
}

export function DealEvidence({ d, outside, close }: { d: LibraryDeal; outside: boolean; close: () => void }) {
  const event = outcomes[d.id];
  return (
    <>
      <div className="dv-row">
        <span className="dv-eyebrow">{outside ? "Outside this status" : "Announcement evidence"}</span>
        <button onClick={close}>Close</button>
      </div>
      <h2>{d.target}</h2>
      <p>
        {d.targetName} · {d.industryGroup}
      </p>
      <p>
        {d.acquirer} · {classify(d)} buyer (analyst classification)
      </p>
      <div className="deal-docs">
        <a target="_blank" rel="noreferrer" href={d.pressRelease}>
          Announced · {d.announced} ↗
        </a>
        <OutcomeLink d={d} />
      </div>
      <p>
        Terms filed {longDate(d.filedOn)}. {event ? event.note : "A closing has not been verified."}
      </p>
      <div className="deal-proof">
        <div className="dv-row">
          <strong>One-day premium</strong>
          <b>{pct(d.premium)}</b>
        </div>
        {d.premium == null ? (
          <p className="deal-warning">{premiumReason(d)}. Excluded from the premium median.</p>
        ) : (
          <p>
            <a href={d.premiumSource ?? d.pressRelease} target="_blank" rel="noreferrer">
              Premium source ↗
            </a>{" "}
            {d.premiumWords}
          </p>
        )}
      </div>
      <div className="deal-proof">
        <div className="dv-row">
          <strong>EV / EBITDA</strong>
          <b>{turn(dealMultiples(d).evEbitda)}</b>
        </div>
        <p>
          {d.period} · revenue {usd(d.revenue)}
        </p>
        {multipleReason(d) && <p className="deal-warning">{multipleReason(d)}. Excluded from the multiple median.</p>}
        {d.ebitda != null && (
          <p>
            EBITDA {usd(d.ebitda)}{" "}
            {d.ebitdaBasis === "proxy" ? (
              <a href={d.ebitdaSource} target="_blank" rel="noreferrer">
                from proxy multiple ↗
              </a>
            ) : (
              "before one-offs and stock compensation."
            )}
          </p>
        )}
      </div>
      <details>
        <summary>Offer to enterprise value · {usd(d.enterpriseValue)}</summary>
        <p>
          {usd(d.offerPrice, "/share")} in {d.consideration === "mixed" ? "cash and stock" : d.consideration} ×{" "}
          {number(d.dilutedShares)}m diluted shares gives {usd(d.equityValue)} of equity.{" "}
          {claimsAdjustment(d.netDebtAndOtherClaims)} Inputs and totals are rounded independently.
        </p>
        {d.debtTakenAsNone && (
          <p className="deal-warning">
            The capture assumed no debt because no debt was tagged and interest was negligible.
          </p>
        )}
        <p>Target office · {event?.office ?? "Unavailable"}</p>
        <p>Financing · {event?.financing ?? "Unavailable"}</p>
      </details>
    </>
  );
}

export default function Deals() {
  const [f, filter] = useState(defaultDealFilter);
  const [status, apply] = useState<Status>("Announced");
  const [groups, store] = useState<DealGroup[]>([]);
  const [picks, pick] = useState<string[]>([]);
  const [scope, view] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [name, rename] = useState("");
  const [issue, fail] = useState("");
  const [saving, save] = useState(false);
  const [detail, inspect] = useState<string | null>(null);
  const [filters, expand] = useState(false);
  const evidence = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const groupSelect = useRef<HTMLSelectElement>(null);
  const industrySelect = useRef<HTMLSelectElement>(null);
  const [canWrite, allow] = useState<boolean | null>(null);

  useEffect(() => {
    try {
      const restored = readDealGroups(localStorage);
      queueMicrotask(() => {
        store(restored);
        allow(true);
      });
    } catch {
      queueMicrotask(() => allow(false));
    }
  }, []);
  function patch(field: keyof typeof f, value: string) {
    filter({ ...f, [field]: value });
    inspect(null);
  }
  function switchGroup(value?: DealGroup) {
    view(value?.name ?? "");
    filter({ ...defaultDealFilter, industry: "" });
    apply("Announced");
    inspect(null);
    pick(value?.ids ?? []);
    rename("");
    fail("");
  }
  function keep() {
    if (!canWrite) return;
    try {
      const next = updateDealGroups(localStorage, { save: { name, ids: picks } });
      if (!next) return fail("Use a new group name and select at least one deal.");
      store(next);
      switchGroup(next.at(-1));
    } catch {
      fail("Could not update local groups. This group was not saved.");
    }
  }
  const group = groups.find((g) => g.name === scope);
  function cancelRemoval() {
    fail("");
    setConfirming(false);
  }
  function removeGroup() {
    if (!canWrite || !group || !confirming) return;
    try {
      const next = updateDealGroups(localStorage, { remove: group });
      if (!next) return fail("This group changed in another tab. Reload to review it before removing it.");
      store(next);
      switchGroup();
      setConfirming(false);
      requestAnimationFrame(() => {
        const select = groupSelect.current;
        (select?.offsetWidth ? select : industrySelect.current)?.focus();
      });
    } catch {
      fail("Could not update local groups. This group was not removed.");
    }
  }
  const base = matchDeals(all, f, group?.ids);
  const announced = cohort(base, "Announced"),
    completed = cohort(base, "Completed");
  const sample = status === "Announced" ? announced : status === "Completed" ? completed : cohort(base, status);
  const selected = sample.deals;
  const other = base.filter((d) => outcomes[d.id]?.status !== "Completed");
  const visibleIds = new Set(selected.map((d) => d.id));
  const outside = base.filter((d) => !visibleIds.has(d.id));
  const missingPremium = selected.filter(premiumReason);
  const missingMultiple = selected.filter(multipleReason);
  const premiums = base.flatMap((d) => (d.premium == null ? [] : [d.premium]));
  const low = Math.min(0, ...premiums),
    high = Math.max(0, ...premiums);
  const suggested =
    selected.find((d) => outcomes[d.id]?.status !== "Completed") ??
    selected.find((d) => d.premium != null && d.premium === sample.premium.median) ??
    selected[0];
  const inspected = detail === null ? suggested : base.find((d) => d.id === detail);
  const frozen = group?.ids.filter((id) => !all.some((d) => d.id === id)).length ?? 0;
  const extraFilters = Object.entries(f).filter(
    ([field, value]) => value && !["search", "industry"].includes(field),
  ).length;
  const exclusions = [
    {
      label: "Outside selected status",
      deals: outside,
      reason: (d: LibraryDeal) => outcomes[d.id]?.status ?? "Unverified",
    },
    { label: "Premium unavailable", deals: missingPremium, reason: premiumReason },
    { label: "EV / EBITDA excluded", deals: missingMultiple, reason: multipleReason },
  ];
  function choose(s: Status) {
    apply(s);
    inspect(null);
  }
  function show(d: LibraryDeal, source: HTMLButtonElement) {
    trigger.current = source;
    inspect(d.id);
    requestAnimationFrame(() => {
      evidence.current?.focus({ preventScroll: true });
      evidence.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function closeEvidence() {
    inspect("");
    if (detail) trigger.current?.focus();
  }
  function reset() {
    view("");
    filter({ ...defaultDealFilter, industry: "" });
    choose("Announced");
  }
  async function exportRows() {
    save(true);
    fail("");
    try {
      await downloadWorkbook(
        dealWorkbook(base, status, f, group ? { count: group.ids.length, missing: frozen } : undefined),
      );
    } catch {
      fail("Could not generate the workbook. Try exporting a smaller group.");
    } finally {
      save(false);
    }
  }
  return (
    <section className="dv-deals deal-book">
      <div className="deal-top">
        <div className="dv-row deal-heading">
          <h1>Deal book</h1>
          <span>SEC library · {longDate(PRECEDENT_LIBRARY.builtOn)} · USD m · Excel includes exclusions</span>
          <button className="dv-primary" disabled={!selected.length || saving} onClick={exportRows}>
            <Download size={15} aria-hidden="true" />
            {saving ? "Preparing…" : "Export frozen Excel"}
          </button>
        </div>
        <div className="dv-tools deal-filters" data-expanded={filters} data-has-groups={groups.length > 0}>
          <select
            ref={industrySelect}
            aria-label="Industry"
            value={f.industry}
            onChange={(e) => patch("industry", e.target.value)}
          >
            <option value="">All industries</option>
            {industries.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <input
            type="search"
            aria-label="Target or buyer"
            placeholder="Target or buyer"
            value={f.search}
            onChange={(e) => patch("search", e.target.value)}
          />
          <select
            ref={groupSelect}
            aria-label="Saved group"
            value={scope}
            onChange={(e) => switchGroup(groups.find((g) => g.name === e.target.value))}
          >
            <option value="">All groups</option>
            {groups.map((g) => (
              <option key={g.name} value={g.name}>
                {g.name}
              </option>
            ))}
          </select>
          <button
            aria-expanded={filters}
            aria-controls="deal-options"
            aria-label="Filters"
            onClick={() => expand(!filters)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            <span>Filters</span>
            {extraFilters || null}
          </button>
          <button className="deal-reset" onClick={reset}>
            Clear filters
          </button>
        </div>
      </div>
      <div id="deal-options" hidden={!filters}>
        <div className="dv-tools">
          <select aria-label="Consideration" value={f.payment} onChange={(e) => patch("payment", e.target.value)}>
            <option value="">All payment types</option>
            {["cash", "stock", "mixed"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          {(
            [
              ["since", "Announced from"],
              ["until", "Announced through"],
              ["closedSince", "Closed from"],
              ["closedUntil", "Closed through"],
              ["minEV", "Min EV ($m)"],
              ["maxEV", "Max EV ($m)"],
            ] as const
          ).map(([field, label], i) => (
            <label key={field}>
              {label}
              <input
                type={i < 4 ? "date" : "number"}
                step={i < 4 ? undefined : "any"}
                value={f[field]}
                onChange={(e) => patch(field, e.target.value)}
              />
            </label>
          ))}
          <select aria-label="Buyer type" value={f.buyer} onChange={(e) => patch("buyer", e.target.value)}>
            <option value="">All buyer types</option>
            {buyers.map((b) => (
              <option key={b}>{b}</option>
            ))}
          </select>
          <select aria-label="Target office" value={f.office} onChange={(e) => patch("office", e.target.value)}>
            <option value="">All target offices</option>
            {offices.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </div>
        <p>
          Search by target, buyer, ticker or CIK. Buyer type is an analyst classification. Principal executive offices
          and financing are available for selected deals only. Dates are inclusive. Close-date filters omit events known
          only by their reporting date.
        </p>
      </div>

      {group && (
        <div className="dv-tools deal-group">
          <span className="deal-picks">Saved group · {group.name}</span>
          <button
            onClick={() => {
              fail("");
              setConfirming(true);
            }}
          >
            Remove group
          </button>
          {confirming && (
            <Sheet title="Remove saved group?" close={cancelRemoval}>
              <p>Remove “{group.name}” from this browser? All transactions and other groups will stay available.</p>
              {issue && <p role="alert">{issue}</p>}
              <div className="dv-sheet-end">
                <button onClick={cancelRemoval}>Cancel</button>
                <button onClick={removeGroup}>Confirm removal</button>
              </div>
            </Sheet>
          )}
        </div>
      )}
      <div className="deal-exhibit">
        <div className="deal-thesis">
          <span className="dv-eyebrow">{f.industry || "All industries"} · Announcement terms</span>
          <h2>One-day offer premium</h2>
          <p>
            {other.length === 1 && outcomes[other[0].id]?.status === "Terminated" ? (
              <>
                The {other[0].target} bid{other[0].premium == null ? "" : " at a " + pct(other[0].premium) + " premium"}{" "}
                was terminated.{" "}
              </>
            ) : other.length > 0 ? (
              <>
                {other.length} of {countLabel(base.length, "bid")} {other.length === 1 ? "lacks" : "lack"} a verified
                close.{" "}
              </>
            ) : null}
            <Movement announced={announced} completed={completed} />
          </p>
        </div>
        <div className="deal-choices" role="group" aria-label="Choose a transaction sample">
          {[announced, completed].map((s) => (
            <button
              className="deal-choice"
              key={s.status}
              aria-pressed={status === s.status}
              onClick={() => choose(s.status)}
            >
              <span className="deal-choice-name">
                <span>{s.status === "Announced" ? "All announcements" : "Use verified completions"}</span>
                <b>{s.deals.length}</b>
              </span>
              <strong>{s.premium.median == null ? "Insufficient" : pct(s.premium.median)}</strong>
              <span>
                {s.premium.usable} usable · {s.premium.excluded} excluded
              </span>
              <PremiumPlot sample={s} low={low} high={high} />
              <span className="deal-ratio">
                EV / EBITDA <b>{multiple(s)}</b>
              </span>
            </button>
          ))}
          {premiums.length > 0 && (
            <span className="deal-legend">
              Scale {pct(low)} to {pct(high)} · line marks the median
            </span>
          )}
        </div>
      </div>

      <div className="dv-tools deal-actions">
        <select aria-label="Transaction status" value={status} onChange={(e) => choose(e.target.value as Status)}>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s} · {byStatus(base, s).length}
            </option>
          ))}
        </select>
        <button
          disabled={!selected.length}
          onClick={() => pick([...new Set([...picks, ...selected.map((d) => d.id)])])}
        >
          Select results
        </button>
        {picks.length > 0 && (
          <>
            <button onClick={() => pick([])}>Clear {picks.length} picked</button>
            <input
              value={name}
              aria-label="New group name"
              placeholder="New group · this browser"
              maxLength={60}
              onChange={(e) => rename(e.target.value)}
            />
            <button onClick={keep} disabled={!canWrite || !name.trim()}>
              Save group
            </button>
          </>
        )}
      </div>
      {picks.length > 0 && (
        <p className="deal-picks">
          {picks.length} picked, including {picks.filter((id) => !visibleIds.has(id)).length} outside this view. Save a
          group to view all picks.
        </p>
      )}
      {frozen > 0 && <p role="alert">{frozen} saved deals are unavailable in this library.</p>}
      {canWrite === false && <p role="alert">Could not read local groups. Saved data has been left untouched.</p>}
      {!confirming && issue && <p role="alert">{issue}</p>}
      <div className="deal-caption" data-primary={["Announced", "Completed"].includes(status)} aria-live="polite">
        <h2>{countLabel(selected.length, status === "Announced" ? "announcement" : status.toLowerCase() + " deal")}</h2>
        <span>
          Median premium{" "}
          <strong>
            {sample.premium.median == null ? "Insufficient" : pct(sample.premium.median)} ({sample.premium.usable})
          </strong>
        </span>
        <span>
          Median EV / EBITDA <strong>{multiple(sample)}</strong>
        </span>
      </div>
      <details className="deal-exclusions">
        <summary>
          Exclusions · {outside.length} by status · {countLabel(missingPremium.length, "premium")} ·{" "}
          {countLabel(missingMultiple.length, "multiple")}
        </summary>
        {exclusions.map(
          ({ label, deals, reason }) =>
            deals.length > 0 && (
              <div key={label}>
                <strong>{label}</strong>
                {deals.map((d) => (
                  <button key={d.id} onClick={(e) => show(d, e.currentTarget)}>
                    {d.target} · {d.announced} · {reason(d)}
                  </button>
                ))}
              </div>
            ),
        )}
        <p>
          Each median needs {MINIMUM_DEALS} usable values. A missing premium can still leave a usable multiple. EV /
          EBITDA needs positive inputs and excludes multiples above {NM_EBITDA_MULTIPLE}x (NM).
        </p>
      </details>

      <div className="deal-workspace" data-detail={!!detail} data-panel={!!inspected}>
        {!selected.length ? (
          <div className="deal-empty">
            <p>
              {status === "Pending"
                ? "No pending status is documented for these bids. An unverified announcement does not establish a pending deal."
                : "No matching transactions. Broaden the filters or restore all announcements."}
            </p>
            {base.length ? (
              <button onClick={() => choose("Announced")}>Restore all announcements</button>
            ) : f.search ? (
              <button onClick={() => patch("search", "")}>Clear search</button>
            ) : (
              <button onClick={reset}>Show all industries</button>
            )}
          </div>
        ) : (
          <div className="dv-scroll" tabIndex={0} role="region" aria-label="Transaction table">
            <table>
              <thead>
                <tr>
                  {[
                    "Target · inspect",
                    "1-day premium",
                    "EV / EBITDA",
                    "Outcome",
                    "Buyer",
                    "Announced",
                    "EV ($m)",
                    "EV / revenue",
                    "Equity ($m)",
                    "Offer ($/share)",
                    "Payment",
                    "EBITDA basis",
                    "Period",
                    "Industry",
                  ].map((s) => (
                    <th scope="col" key={s}>
                      {s}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {selected.map((d) => {
                  const m = dealMultiples(d);
                  return (
                    <tr key={d.id} aria-selected={inspected?.id === d.id}>
                      <td>
                        <div className="deal-target">
                          <label>
                            <input
                              aria-label={"Pick " + d.target + " " + d.announced}
                              type="checkbox"
                              checked={picks.includes(d.id)}
                              onChange={(e) =>
                                pick(e.target.checked ? [...picks, d.id] : picks.filter((t) => t !== d.id))
                              }
                            />
                          </label>
                          <button onClick={(e) => show(d, e.currentTarget)}>
                            {d.target}
                            <small>{d.announced}</small>
                          </button>
                        </div>
                      </td>
                      <td>
                        {d.premium == null ? (
                          <span className="deal-missing">Unavailable</span>
                        ) : (
                          <a href={d.premiumSource ?? d.pressRelease} target="_blank" rel="noreferrer">
                            {pct(d.premium)} ↗
                          </a>
                        )}
                      </td>
                      <td>
                        {ebitdaNotMeaningful(d) ? (
                          <span className="deal-warning">NM</span>
                        ) : m.evEbitda == null ? (
                          <span className="deal-missing">Unavailable</span>
                        ) : (
                          turn(m.evEbitda)
                        )}
                      </td>
                      <td>
                        <OutcomeLink d={d} />
                      </td>
                      <td>{d.acquirer}</td>
                      <td>
                        <a target="_blank" rel="noreferrer" href={d.pressRelease}>
                          {d.announced} ↗
                        </a>
                      </td>
                      <td>{number(d.enterpriseValue)}</td>
                      <td>{turn(m.evRevenue)}</td>
                      <td>{number(d.equityValue)}</td>
                      <td>{number(d.offerPrice, 2)}</td>
                      <td>{d.consideration}</td>
                      <td>{d.ebitda == null ? "—" : d.ebitdaBasis}</td>
                      <td>{d.period}</td>
                      <td>{d.industryGroup}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {inspected && (
          <section
            ref={evidence}
            tabIndex={-1}
            aria-label="Announcement evidence"
            className="deal-detail"
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                closeEvidence();
              }
            }}
          >
            <DealEvidence d={inspected} outside={!visibleIds.has(inspected.id)} close={closeEvidence} />
          </section>
        )}
      </div>
      <p className="deal-foot">
        Excel includes visible results and exclusions. Company models stay separate. SEC library ·{" "}
        {longDate(PRECEDENT_LIBRARY.builtOn)}. USD millions except per share. {all.length} announcements through{" "}
        {longDate(all[0].announced)} · {all.filter((d) => outcomes[d.id]).length} documented outcomes. Select a target
        to inspect its original terms. Outcomes use separate filings or issuer releases. Final terms can differ. Each median needs{" "}
        {MINIMUM_DEALS} usable values. EV / EBITDA above {NM_EBITDA_MULTIPLE}x is excluded (NM).
      </p>
    </section>
  );
}
