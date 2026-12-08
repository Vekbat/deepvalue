"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CheckedStatements } from "@/ai/statementExtraction";
import { PlainPage } from "@/components/shell/PlainPage";
import { Workspace } from "@/components/workspace/Workspace";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import type { UploadedReport } from "@/data/model";
import { EXAMPLE_ID, exampleFingerprint, onUploadsChange, parseUpload, saveUpload, uploadSessionKey, uploadText, yearsRead } from "./uploads";

interface ExampleReading {
  checked: CheckedStatements;
  report: UploadedReport;
  workspace: WorkspaceData;
}

/**
 * Opens a workspace kept in this browser. The server never had it, so there is
 * nothing to draw until the browser's storage has been read. The saved example
 * is the exception: the server holds it, so a link to it opens in any browser,
 * and a copy kept by an earlier version of the app is rebuilt.
 */
export function UploadedWorkspace({ id, initialView }: { id: string; initialView: string }) {
  // Null on the server and in the first paint, which cannot see the browser's storage.
  const raw = useSyncExternalStore(onUploadsChange, () => uploadText(id), () => null);
  const upload = useMemo(() => (raw === null ? undefined : parseUpload(raw)), [raw]);
  const isExample = id === EXAMPLE_ID;
  // The example as the server builds it now; set once fetched, false when it cannot be.
  const [fresh, setFresh] = useState<ExampleReading | false | null>(null);

  useEffect(() => {
    if (!isExample) return;
    let live = true;
    fetch("/api/report/example")
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as ExampleReading;
      })
      .then((reading) => live && setFresh(reading))
      .catch(() => live && setFresh(false));
    return () => {
      live = false;
    };
  }, [isExample]);

  // The fresh example replaces a missing or out-of-date copy, keeping the name and ticker the analyst chose.
  const replacement = useMemo((): WorkspaceData | null => {
    if (!isExample || !fresh || upload === undefined) return null;
    if (upload && exampleFingerprint(upload.workspace) === exampleFingerprint(fresh.workspace)) return null;
    const identity = upload ? upload.workspace.company.identity : fresh.workspace.company.identity;
    return { ...fresh.workspace, company: { ...fresh.workspace.company, identity: { ...fresh.workspace.company.identity, name: identity.name, ticker: identity.ticker } } };
  }, [isExample, fresh, upload]);

  useEffect(() => {
    if (!replacement || !fresh) return;
    saveUpload({
      id: EXAMPLE_ID,
      name: replacement.company.identity.name,
      ticker: replacement.company.identity.ticker,
      fileName: fresh.report.fileName,
      years: yearsRead(fresh.checked),
      savedAt: new Date().toISOString(),
      example: true,
      workspace: replacement,
    });
  }, [replacement, fresh]);

  // The example waits for the server's copy, so it never opens on out-of-date rates.
  if (upload === undefined || (isExample && fresh === null)) return <div className="min-h-dvh bg-paper" aria-busy="true" />;
  const workspace = replacement ?? upload?.workspace;
  if (!workspace) {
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
  return <Workspace key={exampleFingerprint(workspace)} data={workspace} initialView={initialView} sessionKey={uploadSessionKey(id)} />;
}
