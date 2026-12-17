"use client";

import { useCallback, useState } from "react";
import { usePageRequest } from "@/components/ui/usePageRequest";

export interface AiStatus {
  /** Null until the server has answered. */
  configured: boolean | null;
  /** Reports a visitor can have read a day on this copy, or null when there is no limit. */
  reportsPerVisitor: number | null;
}

/** Whether this copy of the app has AI enabled. Asked of the server once per page. */
export function useAiStatus(): AiStatus {
  const [status, setStatus] = useState<AiStatus>({ configured: null, reportsPerVisitor: null });
  usePageRequest(useCallback((signal: AbortSignal) => {
    return fetch("/api/ai/status", { signal })
      .then((response) => {
        if (!response.ok) throw Error("AI status unavailable");
        return response.json() as Promise<{ configured: boolean; reportsPerVisitor?: number | null }>;
      })
      .then((body) => {
        if (!signal.aborted) setStatus({ configured: Boolean(body.configured), reportsPerVisitor: body.reportsPerVisitor ?? null });
      })
      .catch(() => {
        if (!signal.aborted) setStatus({ configured: false, reportsPerVisitor: null });
      });
  }, []));
  return status;
}
