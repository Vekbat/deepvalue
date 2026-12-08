"use client";

import { useEffect, useState } from "react";

export interface AiStatus {
  /** Null until the server has answered. */
  configured: boolean | null;
  model: string | null;
}

/** Whether this copy of the app can call Claude. Asked of the server once per page. */
export function useAiStatus(): AiStatus {
  const [status, setStatus] = useState<AiStatus>({ configured: null, model: null });
  useEffect(() => {
    let live = true;
    fetch("/api/ai/status")
      .then((response) => response.json() as Promise<{ configured: boolean; model: string | null }>)
      .then((body) => {
        if (live) setStatus({ configured: Boolean(body.configured), model: body.model });
      })
      .catch(() => {
        if (live) setStatus({ configured: false, model: null });
      });
    return () => {
      live = false;
    };
  }, []);
  return status;
}
