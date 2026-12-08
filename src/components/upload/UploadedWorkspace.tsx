"use client";

import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { PlainPage } from "@/components/shell/PlainPage";
import { Workspace } from "@/components/workspace/Workspace";
import { onUploadsChange, parseUpload, uploadSessionKey, uploadText } from "./uploads";

/**
 * Opens a workspace kept in this browser. The server never had it, so there is
 * nothing to draw until the browser's storage has been read.
 */
export function UploadedWorkspace({ id, initialView }: { id: string; initialView: string }) {
  // Null on the server and in the first paint, which cannot see the browser's storage.
  const raw = useSyncExternalStore(onUploadsChange, () => uploadText(id), () => null);
  const upload = useMemo(() => (raw === null ? undefined : parseUpload(raw)), [raw]);

  if (upload === undefined) return <div className="min-h-dvh bg-paper" aria-busy="true" />;
  if (!upload) {
    return (
      <PlainPage>
        <h1 className="text-title font-semibold text-balance">This report is not kept in this browser</h1>
        <p className="mt-2 max-w-[60ch] text-lead text-ink-2">
          A workspace built from an uploaded report is kept only in the browser it was read in, and only the six most recent are kept. It may
          have been read in another browser, or cleared with this site&rsquo;s stored data.
        </p>
        <p className="mt-4">
          <Link href="/upload" className="inline-flex h-7 items-center rounded-control border border-field-border bg-paper px-2.5 font-semibold text-ink hover:bg-panel-strong">
            Read a report
          </Link>
        </p>
      </PlainPage>
    );
  }
  return <Workspace data={upload.workspace} initialView={initialView} sessionKey={uploadSessionKey(id)} />;
}
