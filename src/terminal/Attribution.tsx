import { usePageRequest } from "@/components/ui/usePageRequest";
import { useCallback, useEffect, useState } from "react";
import { SavedDate } from "./Controls";
import type { AttributionData, Stress } from "./attributionEngine";
import "./attribution.css";
import type { SavedCase } from "./preferences";
import { staleSnapshot } from "./inspectorView";

type CaseProps = {
  ticker: string;
  version: string;
  cases: SavedCase[];
  saveCase: (c: SavedCase) => void;
  onCase: (label: string) => void;
};

const number = (n: number, digits = 2) =>
  Math.abs(n).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const money = (n: number, signed = false) => (n < 0 ? "−" : signed && n > 0 ? "+" : "") + "$" + number(n);
const percent = (n: number) => (n * 100).toFixed(2) + "%";
const fields = {
  capex: "Capex / sales · bp",
  workingCapital: "NWC / Δ sales · bp",
  wacc: "WACC · bp",
  growth: "Terminal growth · bp",
  exit: "Exit multiple · turns",
  debt: "Net debt · USD m",
  shares: "Diluted shares · %",
} as const;

type Side = "downside" | "upside";
function Waterfall({ bridge, title }: { bridge: NonNullable<AttributionData[Side]>; title: string }) {
  const parts = [
    { label: "Base", before: 0, after: bridge.start, total: true },
    ...bridge.effects.map(({ label, delta }, i) => {
      const before = bridge.effects.slice(0, i).reduce((v, step) => v + step.delta, bridge.start);
      return { label, before, after: before + delta, total: false };
    }),
    { label: title, before: 0, after: bridge.end, total: true },
  ];
  const high = Math.max(...parts.map((r) => r.after), 0);
  const low = Math.min(...parts.map((r) => r.after), 0);
  const x = (value: number) => (100 * (value - low)) / (high - low || 1);
  return (
    <div className="dv-waterfall">
      {parts.map((r) => (
        <div key={r.label}>
          <span>{r.label}</span>
          <span aria-hidden="true" className="dv-fall-track">
            <i style={{ left: x(0) + "%" }} />
            <b
              style={{
                left: x(Math.min(r.before, r.after)) + "%",
                width: Math.abs(x(r.after) - x(r.before)) + "%",
                background: r.total ? "currentColor" : r.after >= r.before ? "var(--mint)" : "var(--salmon)",
              }}
            />
          </span>
          <span>{money(r.after - r.before, !r.total)}</span>
        </div>
      ))}
    </div>
  );
}

function Scenario({ data, side, choose }: { data: AttributionData; side: Side; choose: (side: Side) => void }) {
  const bridge = data[side];
  const peer = data.peer;
  const value = side === "upside" ? peer?.high : peer?.low;
  const { inputs } = data;
  return (
    <>
      <div className="dv-buttons">
        <button aria-pressed={side === "downside"} onClick={() => choose("downside")}>
          Bear
        </button>
        <button aria-pressed={side === "upside"} onClick={() => choose("upside")}>
          Bull
        </button>
      </div>
      {bridge ? (
        <>
          <p>
            {data.stress ? "Analyst stress" : "Saved DCF"} · USD/share · {money(bridge.delta, true)}
          </p>
          <Waterfall bridge={bridge} title={side === "upside" ? "Bull" : "Bear"} />
          <p>
            Year one · Growth {percent(inputs.growth)} → {percent(bridge.yearOne.growth)}. EBITDA margin{" "}
            {percent(inputs.margin)} → {percent(bridge.yearOne.margin)}.
          </p>
          {data.stress && (
            <p className="dv-note">
              Applied changes ·{" "}
              {(Object.keys(fields) as (keyof Stress)[])
                .filter((k) => data.stress![k])
                .map((k) => fields[k] + " " + data.stress![k])
                .join(" / ")}
            </p>
          )}
          {(bridge.start < 0 || bridge.end < 0) && (
            <p className="dv-warn">
              Negative model equity indicates a shortfall. Scenario names describe the assumptions, and higher
              growth can compound losses.
            </p>
          )}
          <p>
            Each driver changes alone from base. Interaction captures the additional movement when all changes
            apply together. Figures rounded independently.
          </p>
          {peer && peer.mid.perShare !== null && value?.perShare != null && (
            <p className="dv-note">
              Separate peer test · {peer.count} peers. Moving from median to{" "}
              {side === "upside" ? "upper" : "lower"} quartile EV / EBITDA ({number(peer.mid.multiple)}x →{" "}
              {number(value.multiple)}x) moves saved value from {money(peer.mid.perShare)} to{" "}
              {money(value.perShare)}. This uses the full saved peer group and excludes peer omissions and DCF
              stress inputs.
            </p>
          )}
          <details>
            <summary>Assumptions and warnings</summary>
            <p>
              Saved DCF · WACC {percent(inputs.wacc)}.{" "}
              {inputs.method !== "exitMultiple" && "Terminal growth " + percent(inputs.terminalGrowth) + ". "}
              {inputs.method !== "perpetuity" && "Exit " + number(inputs.exit) + "x. "}Net debt{" "}
              {money(inputs.debt)}m. {inputs.shareEstimate ? "Estimated diluted shares" : "Diluted shares"} {number(inputs.shares, 4)}m.
              {inputs.shareEstimate && " " + inputs.shareEstimate}
            </p>
            <p>
              Growth shifts two percentage points each year. The largest cost line changes by up to two points,
              capped at 15% of initial margin magnitude and floored at zero. Other inputs stay fixed unless
              stressed below.
            </p>
            {[...new Set([...data.warnings, ...bridge.warnings])].map((w) => (
              <p key={w}>{w}</p>
            ))}
          </details>
        </>
      ) : (
        <p>That case has no valid DCF. Choose another case or reset assumptions.</p>
      )}
    </>
  );
}

function Analysis({ ticker, version, cases, saveCase, onCase }: CaseProps) {
  const [name, rename] = useState("");
  const [side, choose] = useState<Side>("upside");
  const [data, setData] = useState<AttributionData | null>(null);
  const [error, fail] = useState("");
  const [request, apply] = useState<{ stress?: Stress }>({});
  const [busy, setBusy] = useState(true);
  const [reset, resetForm] = useState(0);
  const title = side === "upside" ? "Bull" : "Bear";
  const estimate = data?.[side]?.end;
  const label = busy
    ? "DCF · Calculating…"
    : error || estimate == null
      ? title + " DCF · Unavailable"
      : title + (data?.stress ? " DCF stress · " : " DCF · ") + money(estimate);
  useEffect(() => {
    onCase(label);
    return () => onCase("");
  }, [label, onCase]);

  function refresh(stress?: Stress) {
    setBusy(true);
    fail("");
    apply({ stress });
  }
  usePageRequest(useCallback((signal: AbortSignal) => {
    const params = new URLSearchParams({ ticker, snapshot: version });
    return fetch("/api/terminal/attribution?" + params, {
      signal,
      ...(request.stress && {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.stress),
      }),
    })
      .then(async (r) => {
        const result = await r.json();
        if (signal.aborted) return;
        if (r.status === 409 || (r.ok && result.key !== version)) return fail(staleSnapshot);
        if (!r.ok) return fail(result.error ?? "Could not load the requested scenario.");
        if (result.ticker !== ticker || !result.inputs || (!result.upside && !result.downside))
          return fail("Could not verify the requested scenario.");
        setData(result);
      })
      .catch(() => {
        if (!signal.aborted) fail("Unable to load attribution. Retry the saved case.");
      })
      .finally(() => {
        if (!signal.aborted) setBusy(false);
      });
  }, [ticker, version, request]));

  return (
    <>
      <div role="status">{busy ? "Revaluing both cases…" : ""}</div>
      {error && <p role="alert">{error}</p>}
      {!busy && !error && data && <Scenario data={data} side={side} choose={choose} />}
      {data && !busy && !error && (
        <details>
          <summary>Valuation versions · {cases.length}</summary>
          <p>
            Save both DCF scenarios and applied shocks locally. Reapplying a version uses current financials. Your
            original estimates stay frozen.
          </p>
          <div className="dv-tools">
            <input
              aria-label="Version name"
              maxLength={48}
              value={name}
              placeholder="Version name"
              onChange={(e) => rename(e.target.value)}
            />
            <button
              disabled={!name.trim() || cases.some((c) => c.name === name.trim())}
              onClick={() => {
                const base = data.upside?.start ?? data.downside?.start;
                if (base == null) return;
                saveCase({
                  ticker,
                  name: name.trim(),
                  date: new Date().toISOString(),
                  snapshot: version,
                  base,
                  bull: data.upside?.end ?? null,
                  bear: data.downside?.end ?? null,
                  stress: data.stress,
                });
                rename("");
              }}
            >
              Save version
            </button>
          </div>
          {cases.map((c) => (
            <div className="dv-review" key={c.name}>
              <b>
                {c.name} · <SavedDate date={c.date} />
              </b>
              <p>
                Bear {c.bear == null ? "—" : money(c.bear)} · Base {money(c.base)} · Bull{" "}
                {c.bull == null ? "—" : money(c.bull)}
              </p>
              <p>
                {c.snapshot === version ? "Same snapshot" : "Earlier snapshot " + c.snapshot} ·{" "}
                {c.stress
                  ? Object.entries(c.stress)
                      .filter(([, v]) => v !== 0)
                      .map(([k, v]) => fields[k as keyof Stress] + " " + v)
                      .join(", ")
                  : "Default assumptions"}
              </p>
              <button onClick={() => refresh(c.stress ?? undefined)}>Reapply to current data</button>
            </div>
          ))}
        </details>
      )}
      {data && error !== staleSnapshot && (
        <details>
          <summary>Stress both operating cases</summary>
          <p>
            Changes to saved inputs. Use basis points for rates. Shocks apply across projection years. Other claims
            stay fixed. Changes go to the DCF calculator on this server. Your company model is unchanged.
          </p>
          <form
            key={reset + ":" + JSON.stringify(data.stress)}
            className="dv-stress"
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const stress = Object.fromEntries(
                (Object.keys(fields) as (keyof Stress)[]).map((k) => [k, Number(form.get(k) ?? 0)]),
              ) as Stress;
              refresh(Object.values(stress).some(Boolean) ? stress : undefined);
            }}
          >
            {(Object.keys(fields) as (keyof Stress)[]).map((k) =>
              (k === "growth" && data.inputs.method === "exitMultiple") ||
              (k === "exit" && data.inputs.method === "perpetuity") ? null : (
                <label key={k}>
                  {fields[k]}
                  <input type="number" name={k} required step="any" defaultValue={data.stress?.[k] ?? 0} />
                </label>
              ),
            )}
            <button disabled={busy} type="submit">
              Recalculate stress
            </button>
          </form>
        </details>
      )}
      {error === staleSnapshot ? (
        <button onClick={() => window.location.reload()}>Reload Terminal</button>
      ) : (
        (error || data?.stress) && (
          <button
            disabled={busy}
            onClick={() => {
              resetForm((i) => i + 1);
              refresh();
            }}
          >
            Restore saved cases
          </button>
        )
      )}
    </>
  );
}

export function Attribution(props: CaseProps) {
  const { ticker, version } = props;
  const [open, setOpen] = useState(false);
  return (
    <details className="dv-attribution" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <span>Test assumptions</span>
        <small>DCF scenario attribution</small>
      </summary>
      {open && <Analysis key={ticker + version} {...props} />}
    </details>
  );
}
