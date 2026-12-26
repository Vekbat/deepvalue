"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { builtIndexNote, builtManifest, MarketStatus } from "@/data/marketStatus";
import { longDate } from "@/workspace/format";

type Status = z.infer<typeof MarketStatus>;

/**
 * What the stamp says, from the page's close (`date`), the status the server last gave and the release the page was
 * built with (`pinned`). A carried company's close is its carried release's: only a new release (another manifest, or
 * a status dated after the pinned release) is an update for it, never its own earlier date.
 */
export function marketStamp({ date, version, unsaved = false, carried: own, status, pinned }: { date: string; version?: string;
  unsaved?: boolean; carried?: { asOf: string; flag: string }; status: Status | null | undefined; pinned: ReturnType<typeof builtManifest> }) {
  const ownCarry = own && own.asOf === date ? own : null;
  const changed = Boolean(status && ((ownCarry ? pinned !== null && status.date !== pinned.date : status.date !== date) ||
    (version && version !== status.key) || (pinned && pinned.id !== status.id)));
  const carried = !changed && status?.carried?.count ? status.carried : null;
  const label = unsaved ? "Changes unsaved" : changed ? "Reload for update" : ownCarry ? ownCarry.flag :
    (status?.status === "overdue" ? "Update overdue" : status === null || status?.status === "unknown" ? "Status unavailable" : "Saved prices") +
    (carried ? " · " + carried.count + " not updated" : "");
  return { ownCarry, changed, carried, label };
}

/**
 * The page's close and whether a newer release is out. `carried`: the company on this page is carried (scripts/refresh/
 * carried.ts), so its `date` is its last good release's close by design: the stamp gives the carried flag, never a
 * reload, which would open the same carried values (`flag`: "Not updated this week", or "Not updated for 5 weeks").
 */
export function MarketDate({ date, version, compact = false, unsaved = false, carried: own }: { date: string; version?: string; compact?: boolean;
  unsaved?: boolean; carried?: { asOf: string; flag: string } }) {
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
  const { ownCarry, changed, carried, label } = marketStamp({ date, version, unsaved, carried: own, status, pinned: builtManifest() });
  return (
    <>
      <button type="button" className="market-stamp" aria-haspopup="dialog"
        aria-label={longDate(date) + " · " + label + " · Market data dates"}
        onClick={() => { dialog.current?.showModal(); void refresh(); }}>
        {longDate(date)}{(!compact || label !== "Saved prices") && <span className="block">{label}</span>}
      </button>
      <dialog className="market-dates" aria-label="Market data dates" ref={dialog}>
        <form method="dialog"><h2>Market data dates</h2><button type="submit">Close</button></form>
        {ownCarry ? (
          <p role="status" data-carried-stamp={ownCarry.asOf}>
            <strong>{ownCarry.flag}.</strong> This company&apos;s values, its price included, are those its {longDate(ownCarry.asOf)} release
            published{status && !changed ? ", carried into the " + longDate(status.date) + " release" : ""}. The notice on the page says why.
            Reloading shows the same values until it is updated.
          </p>
        ) : <p>Prices on this page reflect the {longDate(date)} close.</p>}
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
                company&apos;s page says why; <a href={carried.list}>the full list</a> gives every one with its reasons.
              </p>
            )}
            <dl>
              <dt>Last published close</dt><dd>{longDate(status.date)}</dd>
              <dt>US Treasury</dt><dd>{longDate(status.treasury)}</dd>
              <dt>Index membership</dt><dd>{longDate(status.membership)}</dd>
              <dt>Latest beta week starts</dt><dd>{longDate(status.betaWeek)}</dd>
              <dt>Terminal snapshot</dt><dd>{status.key}</dd>
            </dl>
            {builtIndexNote() && <p data-index-note>{builtIndexNote()}</p>}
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
