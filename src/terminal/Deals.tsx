import { useState } from "react";
import { PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { dealMultiples, ebitdaNotMeaningful } from "@/engines/precedents/engine";
import { outcomes, dealStats } from "./outcomes";
import { download } from "./download";
const all = PRECEDENT_LIBRARY.deals;
const groups = Array.from(new Set(all.map((d) => d.industryGroup))).sort();
export default function Deals() {
  const [group, setGroup] = useState("Chemicals"),
    [status, apply] = useState("Announced"),
    [q, set] = useState(""),
    [payment, pay] = useState(""),
    [since, from] = useState("");
  const [error, fail] = useState(false);
  const base = all.filter(
    (d) =>
      (!group || d.industryGroup === group) &&
      (!payment || d.consideration === payment) &&
      (!since || d.announced >= since) &&
      (d.target + " " + d.acquirer).toLowerCase().includes(q.trim().toLowerCase()),
  );
  const selected = base.filter((d) => status === "Announced" || (outcomes[d.id]?.status ?? "Unverified") === status);
  const stats = dealStats(selected);
  const completed = base.filter((d) => outcomes[d.id]?.status === "Completed");
  const bid = dealStats(base),
    closed = dealStats(completed);
  const lost = base.filter((d) => outcomes[d.id]?.status === "Terminated");
  const save = () =>
    download(
      "Transactions",
      [
        [
          "Target",
          "Acquirer",
          "Announced",
          "Status",
          "Effective",
          "EV USD m",
          "EBITDA USD m",
          "EV / EBITDA",
          "Premium (fraction)",
          "Basis",
          "Terms URL",
          "Outcome URL",
          "Premium source",
        ],
        ...selected.map((d) => [
          d.target,
          d.acquirer,
          d.announced,
          outcomes[d.id]?.status ?? "Unverified",
          outcomes[d.id]?.date ?? null,
          d.enterpriseValue,
          d.ebitda,
          dealMultiples(d).evEbitda,
          d.premium,
          d.ebitdaBasis,
          d.pressRelease,
          outcomes[d.id]?.source ?? null,
          d.premiumSource ?? null,
        ]),
      ],
      [
        "Frozen announcement terms · " + status,
        "Library built " + PRECEDENT_LIBRARY.builtOn,
        "EV / EBITDA above 35x excluded. Blank = unavailable or excluded.",
        "Median multiple " + stats.ev + " · median premium " + stats.premium,
        PRECEDENT_LIBRARY.method,
      ],
    ).catch(() => fail(true));
  return (
    <section className="dv-deals">
      <div className="dv-row">
        <h1>Deal book</h1>
        <button className="dv-primary" disabled={!selected.length} onClick={save}>
          Export Excel
        </button>
      </div>
      <p>
        {all.length} announcements through {all[0].announced} · USD millions · only the seven Chemicals outcomes have been
        verified.
      </p>
      <div className="dv-tools">
        <input
          aria-label="Target or buyer"
          placeholder="Target or buyer"
          value={q}
          onChange={(e) => set(e.target.value)}
        />
        <select aria-label="Industry" value={group} onChange={(e) => setGroup(e.target.value)}>
          <option value="">All industries</option>
          {groups.map((g) => (
            <option key={g}>{g}</option>
          ))}
        </select>
        <select aria-label="Consideration" value={payment} onChange={(e) => pay(e.target.value)}>
          <option value="">All payment types</option>
          {["cash", "stock", "mixed"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <label>
          Since <input type="date" value={since} onChange={(e) => from(e.target.value)} />
        </label>
      </div>
      <div className="dv-buttons">
        {["Announced", "Completed", "Terminated", "Unverified"].map((s) => (
          <button key={s} aria-pressed={s === status} onClick={() => apply(s)}>
            {s}
          </button>
        ))}
      </div>
      <div className="dv-kpis">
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
      <details className="dv-review" open={group === "Chemicals"}>
        <summary>Evidence review · calculated from saved sources</summary>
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
      {error && <p role="alert">Could not generate the workbook.</p>}
      {!selected.length ? (
        <p>No matching transactions. Broaden the filters or include unverified announcements.</p>
      ) : (
        <div className="dv-scroll">
          <table>
            <thead>
              <tr>
                {["Target", "Buyer", "Announced", "Outcome", "EV ($m)", "EV / EBITDA", "Basis", "1-day premium"].map(
                  (s) => (
                    <th key={s}>{s}</th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {selected.map((d) => {
                const event = outcomes[d.id],
                  m = dealMultiples(d).evEbitda;
                return (
                  <tr key={d.id}>
                    <td>
                      <a href={d.pressRelease} target="_blank" rel="noreferrer">
                        {d.target} ↗
                      </a>
                    </td>
                    <td>{d.acquirer}</td>
                    <td>{d.announced}</td>
                    <td>
                      {event ? (
                        <a
                          className={event.status === "Completed" ? "up" : "down"}
                          href={event.source}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {event.status} · {event.date} ↗
                        </a>
                      ) : (
                        "Unverified"
                      )}
                    </td>
                    <td>{d.enterpriseValue.toLocaleString("en-US")}</td>
                    <td>{m === null ? (ebitdaNotMeaningful(d) ? "NM" : "—") : m.toFixed(2) + "x"}</td>
                    <td>{d.ebitda == null ? "—" : d.ebitdaBasis}</td>
                    <td>
                      {d.premium == null ? (
                        "—"
                      ) : (
                        <a href={d.premiumSource ?? d.pressRelease} target="_blank" rel="noreferrer">
                          {(100 * d.premium).toFixed(1)}%
                        </a>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p>
        Announcement terms. Medians require three eligible observations. Counts exclude missing inputs and EV / EBITDA
        above 35x (NM). Filed EBITDA uses the library’s adjustments. Proxy multiples use the stated basis.
      </p>
    </section>
  );
}
