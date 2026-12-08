"use client";

import { useEffect, useState } from "react";

export interface AiStatus {
  /** Null until the server has answered. */
  configured: boolean | null;
  model: string | null;
  /** Reports a visitor can have read a day on this copy, or null when there is no limit. */
  reportsPerVisitor: number | null;
}

/** Whether this copy of the app can call Claude. Asked of the server once per page. */
export function useAiStatus(): AiStatus {
  const [status, setStatus] = useState<AiStatus>({ configured: null, model: null, reportsPerVisitor: null });
  useEffect(() => {
    let live = true;
    fetch("/api/ai/status")
      .then((response) => response.json() as Promise<{ configured: boolean; model: string | null; reportsPerVisitor?: number | null }>)
      .then((body) => {
        if (live) setStatus({ configured: Boolean(body.configured), model: body.model, reportsPerVisitor: body.reportsPerVisitor ?? null });
      })
      .catch(() => {
        if (live) setStatus({ configured: false, model: null, reportsPerVisitor: null });
      });
    return () => {
      live = false;
    };
  }, []);
  return status;
}
