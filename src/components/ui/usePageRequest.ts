"use client";

import { useCallback, useEffect, useRef } from "react";

/** The reads `start` began, settled when its promise is, or nothing when they continue outside it. */
type Reads = Promise<unknown> | void;
type Track = (read: Promise<unknown>) => void;
type Start = (signal: AbortSignal, track: Track) => Reads;

/** Interactions that show the visitor is still on a page whose navigation away was abandoned. */
const stayed = ["pointerdown", "keydown", "wheel", "focus"] as const;
const capture = { capture: true };

/**
 * Reads a page makes for itself: cancelled when the page is left, started again if it stays or comes back.
 *
 * - A full navigation can put a document into WebKit's back/forward cache without unmounting React. pagehide cancels
 *   the reads and a restoration starts them again.
 * - WebKit stops a document's loads as soon as a navigation away starts, before pagehide, and reports each fetch it
 *   stops as "Fetch API cannot load … due to access control checks." So while the promise `start` returned is
 *   pending, beforeunload cancels the reads first. The listener is there only then: Firefox keeps no page with a
 *   beforeunload listener in its back/forward cache. A navigation can still be abandoned after beforeunload (a
 *   download, an empty response, the visitor stopping it), so the reads then start again at the next interaction.
 *
 * Returns the cleanup that removes every listener and cancels the reads.
 */
export function pageReads(target: EventTarget, start: Start, restart = true): () => void {
  let controller = new AbortController();
  const run = () => {
    const current = (controller = new AbortController());
    // Peers added or retried later share this signal and can overlap the initial batch.
    let pending = 0;
    const track: Track = (read) => {
      if (current.signal.aborted) return;
      if (++pending === 1) target.addEventListener("beforeunload", leave);
      const settled = () => {
        if (--pending === 0 && controller === current) target.removeEventListener("beforeunload", leave);
      };
      read.then(settled, settled);
    };
    const reads = start(current.signal, track);
    if (reads) track(reads);
  };
  const quiet = () => {
    for (const type of stayed) target.removeEventListener(type, stay, capture);
  };
  const stay = () => {
    quiet();
    if (controller.signal.aborted) run();
  };
  const leave = () => {
    target.removeEventListener("beforeunload", leave);
    controller.abort();
    if (!restart) return;
    for (const type of stayed) target.addEventListener(type, stay, capture);
  };
  const hide = () => {
    target.removeEventListener("beforeunload", leave);
    quiet();
    controller.abort();
  };
  const show = (event: Event) => {
    if (restart && (event as PageTransitionEvent).persisted && controller.signal.aborted) run();
  };
  target.addEventListener("pagehide", hide);
  target.addEventListener("pageshow", show);
  run();
  return () => {
    target.removeEventListener("pagehide", hide);
    target.removeEventListener("pageshow", show);
    hide();
  };
}

/** pageReads on this window, for as long as the component is mounted. Return the reads' promise from `start`. */
export function usePageRequest(start: Start, attempt = 0) {
  useEffect(() => pageReads(window, start), [start, attempt]);
}

/** An explicit action, possibly paid. Only a new user gesture may start another attempt. */
export function usePageAction() {
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  return useCallback((action: (signal: AbortSignal) => Promise<void>) => {
    cancel.current?.();
    const cleanup = pageReads(window, (signal) => action(signal).finally(() => {
      if (cancel.current === cleanup) {
        cancel.current = null;
        cleanup();
      }
    }), false);
    cancel.current = cleanup;
  }, []);
}
