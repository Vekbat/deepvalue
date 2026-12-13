import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Snapshot } from "./data";
import type { Desk } from "./Navigation";
import { lists, screenRows } from "./filters";
import {
  activeFilter,
  fresh,
  readPreferences,
  readVisit,
  type MonitorVisit,
  type OpenEvidence,
  type Prefs,
  type WorkspaceView,
} from "./preferences";

const narrowLayout = "(max-width: 58rem), (max-height: 31rem) and (pointer: coarse)";
const shortLayout = "(min-width: 35rem) and (max-height: 31rem)";
function listen(change: () => void) {
  const queries = [matchMedia(narrowLayout), matchMedia(shortLayout)];
  for (const q of queries) q.addEventListener("change", change);
  return () => {
    for (const q of queries) q.removeEventListener("change", change);
  };
}
export function useTerminalLayout() {
  return useSyncExternalStore(
    listen,
    () => (!matchMedia(narrowLayout).matches ? "wide" : matchMedia(shortLayout).matches ? "short" : "narrow"),
    () => "wide",
  );
}

const storage = "deepvalue:terminal:v1";
type Persistence = "loading" | "ready" | "corrupt" | "unavailable";

type Detail = {
  ticker: string;
  field?: OpenEvidence["field"];
  omitted?: string;
  filingsTrace: number;
  trace: number;
};

/** Never write the initial server defaults over a returning visitor’s browser work. */
export function useWorkspace({ rows, key }: Snapshot) {
  const [checked, pick] = useState<string[]>([]);
  const [target, setTarget] = useState<Detail | null>(null);
  const [full, setFull] = useState(false);
  const arrival = useRef<MonitorVisit | null>(null);
  const takeArrival = useCallback(() => {
    const visit = arrival.current;
    arrival.current = null;
    return visit;
  }, []);
  const [p, update] = useState(fresh);
  const [previousView, preview] = useState<WorkspaceView | null>(null);
  const [persistence, storageState] = useState<Persistence>("loading");
  const [desk, open] = useState<Desk>("Monitor");
  const [message, say] = useState("");
  const patch = useCallback((change: Partial<Prefs>) => update((s) => ({ ...s, ...change })), []);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    let raw = null,
      unavailable = false;
    try {
      raw = localStorage.getItem(storage);
    } catch {
      unavailable = true;
    }
    const visit = params.has("screen") ? null : readVisit(history.state?.dvMonitor, key, rows);
    const view = visit?.preview ? new URLSearchParams({ screen: JSON.stringify(visit.preview) }) : params;
    const result = readPreferences(raw, view);
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      // Another tab may have moved the selection since this page was last visible.
      update(visit?.ticker ? { ...result.state, selected: visit.ticker } : result.state);
      preview(result.previousView);
      storageState(unavailable ? "unavailable" : result.corrupt ? "corrupt" : "ready");
      if (result.invalidLink) say("This shared screen is unavailable. Your saved work is unchanged.");
      if (visit) {
        pick(visit.checked);
        setFull(visit.full);
        arrival.current = visit;
        if (visit.evidence) setTarget({ ...visit.evidence, trace: 1, filingsTrace: 0 });
      } else if (!params.has("screen") && params.get("desk") === "deals") open("Deals");
      if (params.has("screen") || history.state?.dvMonitor) {
        const next = { ...history.state };
        delete next.dvMonitor;
        params.delete("screen");
        const rest = params.toString();
        try {
          history.replaceState(next, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
        } catch {
          // Some embedded browsers disallow history writes. The selected screen is still usable.
        }
      }
    });
    return () => {
      active = false;
    };
  }, [key, rows]);
  useEffect(() => {
    if (persistence !== "ready") return;
    try {
      // Let private edits persist during a link preview, preserving the visitor's last view.
      const saved = previousView ? { ...p, ...previousView, filter: activeFilter(p, previousView.filter) } : p;
      localStorage.setItem(storage, JSON.stringify(saved));
    } catch {
      queueMicrotask(() => storageState("unavailable"));
    }
  }, [p, persistence, previousView]);

  function endPreview(keep: boolean) {
    if (!keep && previousView) patch({ ...previousView, filter: activeFilter(p, previousView.filter) });
    preview(null);
  }

  const names = useMemo(() => Object.fromEntries(rows.map((r) => [r.ticker, r.name])), [rows]);
  const groups = useMemo<Record<string, string[]>>(
    () => ({
      ...lists,
      Starred: p.stars,
      ...Object.fromEntries(p.lists.map((l) => ["List · " + l.name, l.tickers])),
    }),
    [p.stars, p.lists],
  );
  // Editing a watchlist should only move the table when that list is the current universe.
  const activeList = groups[p.filter.scope];
  const screen = useMemo(
    () => screenRows(rows, p.filter, activeList ? { [p.filter.scope]: activeList } : {}, p.sort, p.desc),
    [rows, p.filter, activeList, p.sort, p.desc],
  );
  const current = screen.visible.find((r) => r.ticker === p.selected) ?? screen.visible[0];
  const select = useCallback((ticker: string, inList = true) => {
    update((s) => ({
      ...s,
      selected: inList ? ticker : s.selected,
      recent: [ticker, ...s.recent.filter((t) => t !== ticker)].slice(0, 6),
    }));
  }, []);
  const temporary = persistence === "corrupt" || persistence === "unavailable";
  return {
    p,
    patch,
    desk,
    open,
    message,
    say,
    persistence,
    temporary,
    names,
    groups,
    screen,
    current,
    select,
    previousView,
    endPreview,
    takeArrival,
    checked,
    pick,
    full,
    setFull,
    target,
    setTarget,
  };
}
