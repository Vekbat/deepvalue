"use client";

import { useEffect } from "react";

/** A full navigation can put a document into WebKit's back/forward cache
 * without unmounting React. Cancel reads then, and restart on restoration. */
export function usePageRequest(start: (signal: AbortSignal) => void, attempt = 0) {
  useEffect(() => {
    let controller = new AbortController();
    const stop = () => controller.abort();
    const resume = (event: PageTransitionEvent) => {
      if (!event.persisted || !controller.signal.aborted) return;
      controller = new AbortController();
      start(controller.signal);
    };
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", resume);
    start(controller.signal);
    return () => {
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", resume);
      stop();
    };
  }, [start, attempt]);
}
