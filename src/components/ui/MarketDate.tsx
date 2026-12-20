"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { builtManifest, MarketStatus } from "@/data/marketStatus";
import { longDate } from "@/workspace/format";

type Status = z.infer<typeof MarketStatus>;

export function MarketDate({ date, version, compact = false, unsaved = false }: { date: string; version?: string; compact?: boolean; unsaved?: boolean }) {
  const [status, setStatus] = useState<Status | null | undefined>();
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (pending.current || document.hidden) return;
    const controller = new AbortController();
    pending.current = controller;
    // WebKit stops a page's loads as soon as a navigation away starts, before pagehide, and reports each fetch it
    // stops (usePageRequest.ts). Cancel this one first, detached so the navigation never reports a false outage. The
    // listener is there only while the read is, as it would keep the page out of Firefox's back/forward cache.
    const leave = () => {
      if (pending.current === controller) pending.current = null;
      controller.abort();
    };
    window.addEventListener("beforeunload", leave);
    const cancel = window.setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/market-status", {cache:"no-store", signal:controller.signal});
      if (!response.ok) throw Error();
      const next = MarketStatus.parse(await response.json());
      if (pending.current === controller) setStatus(next);
    } catch {
      if (pending.current === controller) setStatus(null);
    } finally {
      window.removeEventListener("beforeunload", leave);
      window.clearTimeout(cancel);
      if (pending.current === controller) pending.current = null;
    }
  }, []);
  useEffect(() => {
    // pagehide can precede unmount or suspend the document in WebKit.
    // Detach first so a navigation never reports a false outage. Timeouts
    // still surface as unavailable and can be retried from the dialog.
    const stop = () => {
      const current = pending.current;
      pending.current = null;
      current?.abort();
    };
    window.addEventListener("pagehide", stop);
    const initial = window.setTimeout(refresh, 0);
    const timer = window.setInterval(refresh, 15 * 60 * 1000);
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("pageshow",refresh);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
      window.removeEventListener("pagehide", stop);
      stop();
      document.removeEventListener("visibilitychange",refresh);
      window.removeEventListener("pageshow",refresh);
    };
  }, [refresh]);
  const pinned = builtManifest();
  const changed = status && (status.date !== date || (version && version !== status.key) ||
    (pinned && pinned.id !== status.id));
  const carried = !changed && status?.carried?.count ? status.carried : null;
  const label = (unsaved ? "Changes unsaved" : changed ? "Reload for update" : status?.status === "overdue" ? "Update overdue" :
    status === null || status?.status === "unknown" ? "Status unavailable" : "Saved prices") +
    (carried ? " · " + carried.count + " not updated" : "");
  return (
    <>
      <button type="button" className="market-stamp" aria-haspopup="dialog"
        aria-label={longDate(date) + " · " + label + " · Market data dates"}
        onClick={() => { dialog.current?.showModal(); void refresh(); }}>
        {longDate(date)}{(!compact || label !== "Saved prices") && <span className="block">{label}</span>}
      </button>
      <dialog className="market-dates" aria-label="Market data dates" ref={dialog}>
        <form method="dialog"><h2>Market data dates</h2><button type="submit">Close</button></form>
        <p>Prices on this page reflect the {longDate(date)} close.</p>
        {unsaved && (
          <p role="alert"><strong>Changes unsaved.</strong> Another tab or a storage limit may have prevented saving. Copy your edits before leaving this page.</p>
        )}
        {changed ? (
          <p>The published snapshot changed.{!unsaved && " Save your work, then reload to compare the latest data."}</p>
        ) : !status ? (
          <p role="status">{status === null ? "Freshness unavailable. Your saved prices are still visible." : "Checking published dates…"}</p>
        ) : (
          <>
            {status.status === "overdue" && status.expected &&
              <p role="status"><strong>Update overdue.</strong> The {longDate(status.expected)} close has yet to publish.</p>}
            {status.status === "unknown" && <p>Refresh timing unavailable.</p>}
            {carried && (
              <p role="status" data-carried-count={carried.count}>
                <strong>{carried.count === 1 ? "1 company" : carried.count + " companies"} not updated this week:</strong>{" "}
                {carried.issuers.map((c) => c.ticker + (c.asOf ? " (values as of " + longDate(c.asOf) + ")" : " (withheld)")).join(", ")}
                {carried.count > carried.issuers.length && ", and " + (carried.count - carried.issuers.length) + " more"}. Each
                company&apos;s page says why.
              </p>
            )}
            <dl>
              <dt>Last published close</dt><dd>{longDate(status.date)}</dd>
              <dt>US Treasury</dt><dd>{longDate(status.treasury)}</dd>
              <dt>Index membership</dt><dd>{longDate(status.membership)}</dd>
              <dt>Latest beta week starts</dt><dd>{longDate(status.betaWeek)}</dd>
              <dt>Terminal snapshot</dt><dd>{status.key}</dd>
            </dl>
            <p>{status.companies} companies and {status.outsidePeers} outside peers. These observations have different dates and do not support a point-in-time backtest.</p>
          </>
        )}
        <p>Weekly checks start Friday at 6 PM New York time. A missing update is flagged Saturday at noon.</p>
        {changed && !unsaved ? <button type="button" onClick={() => window.location.reload()}>Reload page</button> :
          status === null && <button type="button" onClick={refresh}>Try again</button>}
      </dialog>
    </>
  );
}
