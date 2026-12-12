import { useEffect, useState } from "react";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import type { LibraryDeal } from "@/data/precedents/types";
import { dealMultiples, ebitdaNotMeaningful, MINIMUM_DEALS, NM_EBITDA_MULTIPLE } from "@/engines/precedents/engine";
import { outcomes, dealStats } from "./outcomes";
import {
  byStatus,
  classify,
  dealRecords,
  defaultDealFilter,
  groupSchema,
  matchDeals,
  statuses,
  type DealGroup,
  type Status,
} from "./dealBook";
import { download } from "./download";
import "./deals.css";

const all = PRECEDENT_LIBRARY.deals;
const industries = Array.from(new Set(all.map((d) => d.industryGroup))).sort();
const offices = Array.from(new Set(all.flatMap((d) => outcomes[d.id]?.office ?? []))).sort();
const buyers = Array.from(new Set(all.map(classify))).sort();
const key = "deepvalue.deals.groups.v1";
const number = (v: number | null) => (v == null ? "—" : v.toLocaleString("en-US", { maximumFractionDigits: 4 }));
const turn = (v: number | null) => (v == null ? "—" : v.toFixed(2) + "x");

function Evidence({ d, close }: { d: LibraryDeal; close: () => void }) {
  const event = outcomes[d.id];
  return (
    <section className="dv-review deal-detail" aria-label="Announcement evidence">
      <div className="dv-row">
        <strong>
          {d.targetName} · {d.period}
        </strong>
        <button onClick={close}>Close</button>
      </div>
      <p>
        <a target="_blank" rel="noreferrer" href={d.pressRelease}>
          Announcement ↗
        </a>{" "}
        · {d.announced} · filed {d.filedOn} · {d.industryGroup} · {d.acquirer} ({classify(d)}, analyst classification)
      </p>
      <p>
        {event ? (
          <>
            <a target="_blank" rel="noreferrer" href={event.source}>
              {event.status} · {event.reported ? "by " : ""}
              {event.date} ↗
            </a>{" "}
            {event.note}
          </>
        ) : (
          "Outcome unverified. Excluded from completed transactions."
        )}
      </p>
      <p>
        Offer ${number(d.offerPrice)} per share in {d.consideration === "mixed" ? "cash and stock" : d.consideration} ×{" "}
        {number(d.dilutedShares)}m diluted shares gives ${number(d.equityValue)}m of equity. Add net debt and other
        claims of ${number(d.netDebtAndOtherClaims)}m to reach ${number(d.enterpriseValue)}m of enterprise value. Inputs
        rounded independently.{" "}
        {d.debtTakenAsNone && "The capture assumed no debt because no debt was tagged and interest was negligible."}
      </p>
      <p>
        Revenue ${number(d.revenue)}m · EBITDA{" "}
        {d.ebitda == null ? (
          "unavailable"
        ) : (
          <>
            ${number(d.ebitda)}m{" "}
            {d.ebitdaBasis === "proxy" ? (
              <a href={d.ebitdaSource} target="_blank" rel="noreferrer">
                from proxy multiple ↗
              </a>
            ) : (
              "before one-offs and stock compensation"
            )}
          </>
        )}{" "}
        {ebitdaNotMeaningful(d) && " · EV / EBITDA excluded above " + NM_EBITDA_MULTIPLE + "x."}
      </p>
      {d.premium != null && (
        <p>
          <a href={d.premiumSource ?? d.pressRelease} target="_blank" rel="noreferrer">
            One-day premium ↗
          </a>{" "}
          · {d.premiumWords ?? (100 * d.premium).toFixed(2) + "%"}
        </p>
      )}
      <p>
        Target office · {event?.office ?? "Unavailable"} · Financing · {event?.financing ?? "Unavailable"}
      </p>
    </section>
  );
}

export default function Deals() {
  const [f, filter] = useState(defaultDealFilter);
  const [status, apply] = useState<Status>("Announced");
  const [groups, store] = useState<DealGroup[]>([]);
  const [picks, pick] = useState<string[]>([]);
  const [scope, view] = useState("");
  const [name, rename] = useState("");
  const [issue, fail] = useState("");
  const [saving, save] = useState(false);
  const [detail, inspect] = useState("");
  const [canWrite, allow] = useState(false);

  useEffect(() => {
    try {
      const restored = groupSchema.parse(JSON.parse(localStorage.getItem(key) ?? "[]"));
      queueMicrotask(() => {
        store(restored);
        allow(true);
      });
    } catch {
      queueMicrotask(() => fail("Could not read local groups. Saved data has been left untouched."));
    }
  }, []);
  function patch(field: keyof typeof f, value: string) {
    filter({ ...f, [field]: value });
    inspect("");
  }
  function switchGroup(value: string) {
    view(value);
    filter({ ...defaultDealFilter, industry: "" });
    apply("Announced");
    inspect("");
    pick(groups.find((g) => g.name === value)?.ids ?? []);
    rename("");
  }
  function keep() {
    const parsed = groupSchema.safeParse([...groups, { name: name.trim(), ids: picks }]);
    if (!canWrite || !parsed.success || groups.some((g) => g.name.toLowerCase() === name.trim().toLowerCase())) {
      fail("Use a new group name and select at least one deal.");
      return;
    }
    try {
      localStorage.setItem(key, JSON.stringify(parsed.data));
      store(parsed.data);
      view(name.trim());
      filter({ ...defaultDealFilter, industry: "" });
      apply("Announced");
      rename("");
      fail("");
    } catch {
      fail("Local storage is unavailable. This group was not saved.");
    }
  }
  const group = groups.find((g) => g.name === scope);
  const base = matchDeals(all, f, group?.ids);
  const selected = byStatus(base, status);
  const completed = byStatus(base, "Completed"),
    lost = byStatus(base, "Terminated");
  const stats = dealStats(selected),
    bid = dealStats(base),
    closed = dealStats(completed);
  const inspected = selected.find((d) => d.id === detail);
  const frozen = group?.ids.filter((id) => !all.some((d) => d.id === id)).length ?? 0;
  async function exportRows() {
    save(true);
    fail("");
    try {
      await download("Transactions", dealRecords(selected), [
        "Frozen announcement terms · " + status + " · " + selected.length + " records",
        "Library built " + PRECEDENT_LIBRARY.builtOn,
        "EV / EBITDA above " + NM_EBITDA_MULTIPLE + "x excluded. Blank = unavailable or excluded.",
        "Median multiple " +
          stats.ev +
          " · median premium " +
          stats.premium +
          " · " +
          MINIMUM_DEALS +
          " observations required per field",
        "Buyer type is an analyst classification. Office is the target’s principal executive office in the linked filing.",
        "Terms are as announced. Closing prices may have changed. Review the linked outcome filing.",
        PRECEDENT_LIBRARY.method,
      ]);
    } catch {
      fail("Could not generate the workbook. Try exporting a smaller group.");
    } finally {
      save(false);
    }
  }
  return (
    <section className="dv-deals deal-book">
      <div className="dv-row">
        <h1>Deal book</h1>
        <button className="dv-primary" disabled={!selected.length || saving} onClick={exportRows}>
          {saving ? "Preparing…" : "Export Excel"}
        </button>
      </div>
      <p>
        {all.length} announcements through {all[0].announced} · {all.filter((d) => outcomes[d.id]).length} documented
        outcomes · USD millions except per share
      </p>
      <div className="dv-tools">
        <input
          type="search"
          aria-label="Target or buyer"
          placeholder="Target, buyer, ticker or CIK"
          value={f.search}
          onChange={(e) => patch("search", e.target.value)}
        />
        <select aria-label="Industry" value={f.industry} onChange={(e) => patch("industry", e.target.value)}>
          <option value="">All industries</option>
          {industries.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <select aria-label="Consideration" value={f.payment} onChange={(e) => patch("payment", e.target.value)}>
          <option value="">All payment types</option>
          {["cash", "stock", "mixed"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select aria-label="Saved group" value={scope} onChange={(e) => switchGroup(e.target.value)}>
          <option value="">All groups</option>
          {groups.map((g) => (
            <option key={g.name}>{g.name}</option>
          ))}
        </select>
        <button
          onClick={() => {
            view("");
            filter({ ...defaultDealFilter, industry: "" });
            apply("Announced");
            inspect("");
          }}
        >
          Clear filters
        </button>
      </div>
      <details>
        <summary>Dates, enterprise value, buyer type and location</summary>
        <div className="dv-tools">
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
              <input type={i < 4 ? "date" : "number"} value={f[field]} onChange={(e) => patch(field, e.target.value)} />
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
          Buyer type is an analyst classification. Principal executive offices and financing are available for selected
          deals only. Dates are inclusive. Close-date filters omit events known only by their reporting date.
        </p>
      </details>
      <div className="dv-buttons">
        {statuses.map((s) => (
          <button
            key={s}
            aria-pressed={s === status}
            onClick={() => {
              apply(s);
              inspect("");
            }}
          >
            {s === "Announced" ? "All bids" : s} · {byStatus(base, s).length}
          </button>
        ))}
      </div>
      <div className="dv-kpis" aria-live="polite">
        <span>
          Transactions<strong>{selected.length}</strong>
        </span>
        <span>
          Median EV / EBITDA<strong>{stats.ev}</strong>
        </span>
        <span>
          Median premium<strong>{stats.premium}</strong>
        </span>
      </div>
      <details className="dv-review" open={f.industry === "Chemicals"}>
        <summary>Evidence review · announcement terms</summary>
        <p>
          {completed.length} verified completions and {lost.length} terminations across {base.length} matching bids.
          Median premiums move from {bid.premium} for announcements to {closed.premium} for confirmed completions.
        </p>
        {lost.map((d) => (
          <p key={d.id}>
            <a href={outcomes[d.id]?.source} target="_blank" rel="noreferrer">
              {d.acquirer} / {d.target} · termination notice ↗
            </a>
          </p>
        ))}
        <button onClick={() => apply(status === "Completed" ? "Announced" : "Completed")}>
          {status === "Completed" ? "Restore all bids" : "Use verified completions"}
        </button>
      </details>
      <div className="dv-tools">
        <button
          disabled={!selected.length}
          onClick={() => pick([...new Set([...picks, ...selected.map((d) => d.id)])])}
        >
          Select results
        </button>
        <button disabled={!picks.length} onClick={() => pick([])}>
          Clear {picks.length} picked
        </button>
        <input
          value={name}
          aria-label="New group name"
          placeholder="New group · this browser"
          maxLength={60}
          onChange={(e) => rename(e.target.value)}
        />
        <button onClick={keep} disabled={!canWrite || !picks.length || !name.trim()}>
          Save group
        </button>
      </div>
      {picks.length > 0 && (
        <p>
          {picks.length} picked, including {picks.filter((id) => !selected.some((d) => d.id === id)).length} outside
          this view. Excel exports the visible results. Save the group to view all picks.
        </p>
      )}
      {frozen > 0 && <p role="alert">{frozen} saved deals are unavailable in this library.</p>}
      {issue && <p role="alert">{issue}</p>}
      {inspected && <Evidence d={inspected} close={() => inspect("")} />}
      {!selected.length ? (
        <p>
          {status === "Pending"
            ? "No pending status is documented for these bids. An unverified announcement does not establish a pending deal."
            : "No matching transactions. Broaden the filters or restore all bids."}
        </p>
      ) : (
        <div className="dv-scroll" tabIndex={0} role="region" aria-label="Transaction table">
          <table>
            <thead>
              <tr>
                {[
                  "Target · inspect",
                  "Outcome",
                  "Buyer",
                  "Announced",
                  "EV ($m)",
                  "EV / EBITDA",
                  "1-day premium",
                  "EV / revenue",
                  "Equity ($m)",
                  "Offer ($)",
                  "Payment",
                  "Basis",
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
                const event = outcomes[d.id],
                  m = dealMultiples(d);
                return (
                  <tr key={d.id}>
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
                        <button aria-pressed={detail === d.id} onClick={() => inspect(detail === d.id ? "" : d.id)}>
                          {d.target}
                        </button>
                      </div>
                    </td>
                    <td>
                      {event ? (
                        <a
                          className={event.status === "Completed" ? "up" : "down"}
                          href={event.source}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {event.status} · {event.reported ? "by " : ""}
                          {event.date} ↗
                        </a>
                      ) : (
                        "Unverified"
                      )}
                    </td>
                    <td>{d.acquirer}</td>
                    <td>{d.announced}</td>
                    <td>{number(d.enterpriseValue)}</td>
                    <td>{ebitdaNotMeaningful(d) ? "NM" : turn(m.evEbitda)}</td>
                    <td>
                      {d.premium == null ? (
                        "—"
                      ) : (
                        <a href={d.premiumSource ?? d.pressRelease} target="_blank" rel="noreferrer">
                          {(d.premium * 100).toFixed(2)}%
                        </a>
                      )}
                    </td>
                    <td>{turn(m.evRevenue)}</td>
                    <td>{number(d.equityValue)}</td>
                    <td>{number(d.offerPrice)}</td>
                    <td>{d.consideration}</td>
                    <td>{d.ebitda == null ? "—" : d.ebitdaBasis}</td>
                    <td>{d.industryGroup}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p>
        Source · SEC announcement library, {PRECEDENT_LIBRARY.builtOn}. Select a target for the original terms. Outcome
        links establish closing or termination independently. Final terms can differ. Each median needs {MINIMUM_DEALS}{" "}
        eligible observations. Counts exclude missing inputs and EV / EBITDA over {NM_EBITDA_MULTIPLE}x (NM).
      </p>
    </section>
  );
}
