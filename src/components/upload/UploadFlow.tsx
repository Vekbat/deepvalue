"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type FormEvent } from "react";
import type { CheckedStatements } from "@/ai/statementExtraction";
import { modelName } from "@/ai/modelName";
import { useAiStatus } from "@/components/ai/useAiStatus";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import type { WorkspaceData } from "@/components/workspace/WorkspaceProvider";
import type { UploadedReport } from "@/data/model";
import { longDate } from "@/workspace/format";
import { UnreadableReportError } from "@/data/documents/text";
import { readInBrowser, SEND_AS_FILE_BYTES } from "./readInBrowser";
import { ReportReview } from "./ReportReview";
import { listUploads, newUploadId, onUploadsChange, saveUpload, uploadsText, yearsRead, type UploadEntry } from "./uploads";

/** What the server sends back for a report: the reading, figure by figure, and the workspace built on it. */
interface Reading {
  checked: CheckedStatements;
  report: UploadedReport;
  workspace: WorkspaceData;
  fromCache: boolean;
  /** Set for the saved example. */
  savedOn?: string;
  url?: string;
}

/** The same limit the server holds to. */
const MAX_BYTES = 40 * 1024 * 1024;
const ACCEPT = ".pdf,.htm,.html,.xhtml,.xlsx,.csv,application/pdf,text/html,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const KNOWN = /\.(pdf|html?|xhtml|xlsx|csv)$/i;
const TICKER = /^[A-Z0-9][A-Z0-9.\-]{0,7}$/;

const size = (bytes: number): string => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
/** The reading's headline: whose report, which years, and how many of its figures the app found in the text. */
function reviewTitle(reading: Reading, name: string): string {
  const { figures, verified } = reading.checked;
  const found = verified === figures ? `all ${figures} figures found in the report` : `${verified} of ${figures} figures found in the report`;
  return `${name}, ${yearsRead(reading.checked)}: ${found}`;
}

/** The latest diluted share count the workspace was built on, and whether it is notional (the report states none). */
function sharesRead(workspace: WorkspaceData): { millions: number | null; notional: boolean } {
  const shares = workspace.company.ltm.incomeStatement?.weightedAverageSharesOutDiluted;
  if (!shares) return { millions: null, notional: true };
  const notional = shares.source.kind === "derived" && shares.source.formula.startsWith("Notional");
  return { millions: notional ? null : shares.value / 1_000_000, notional };
}

const PROBLEM: Record<"name" | "ticker" | "shares", string> = {
  name: "Give the company a name of at least two characters.",
  ticker: "A short name is one to eight letters or digits, with no spaces: a ticker such as SHEL or 7203.T, or any code for a private company.",
  shares: "Enter the diluted share count in millions as a number above zero, for example 12.5, or leave it empty.",
};

function Review({
  reading,
  onOpen,
  onAgain,
  opening,
}: {
  reading: Reading;
  onOpen: (name: string, ticker: string, sharesMillions: number | null) => void;
  onAgain?: () => void;
  opening: boolean;
}) {
  const { checked, report, workspace } = reading;
  const read = sharesRead(workspace);
  const [name, setName] = useState(workspace.company.identity.name);
  const [ticker, setTicker] = useState(workspace.company.identity.ticker);
  const [shares, setShares] = useState(read.millions !== null ? String(Number(read.millions.toFixed(3))) : "");
  const [problem, setProblem] = useState<"name" | "ticker" | "shares" | null>(null);
  const left = checked.figures - checked.verified;
  const warnings = workspace.company.warnings.filter((warning) => warning.severity !== "info");
  const unit = report.format.toLowerCase() === "pdf" ? "pages" : "parts";

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const cleanName = name.trim();
    const cleanTicker = ticker.trim().toUpperCase();
    if (cleanName.length < 2) return setProblem("name");
    if (!TICKER.test(cleanTicker)) return setProblem("ticker");
    const typed = shares.trim().replace(/,/g, "");
    const millions = typed === "" ? null : Number(typed);
    if (millions !== null && !(Number.isFinite(millions) && millions > 0 && millions < 1e7)) return setProblem("shares");
    // Unchanged from what was read: the workspace already built is used.
    const unchanged = millions === null || (read.millions !== null && Math.abs(millions - read.millions) < 0.0005);
    onOpen(cleanName, cleanTicker, unchanged ? null : millions);
  };

  const about = [
    checked.business || null,
    checked.currency ? `Figures in ${checked.currency}` : "The report's currency was not found",
    `Claude read ${report.partsRead === report.parts ? `all ${report.parts}` : `${report.partsRead} of the ${report.parts}`} ${unit} of ${report.fileName}`,
  ].filter(Boolean);

  return (
    <Exhibit
      lead
      title={reviewTitle(reading, workspace.company.identity.name)}
      description={
        <>
          {about.join(". ")}.{" "}
          {left > 0
            ? `The ${left === 1 ? "figure that was not found is" : `${left} figures that were not found are`} struck through below and left out of the workspace, each with the reason.`
            : "Every figure below goes into the workspace, with its page and passage as its source."}
        </>
      }
      source={
        <>
          Read by {modelName(report.model)}
          {reading.savedOn ? `, saved ${longDate(reading.savedOn)}` : ""} from {report.fileName}
          {reading.url ? (
            <>
              {" "}
              (
              <a href={reading.url} className="underline underline-offset-2 hover:no-underline">
                the report
              </a>
              )
            </>
          ) : null}
          . Every figure was then checked against the report&rsquo;s text by the app, not by Claude: a figure is kept only if the passage it was read
          from is in the report and the figure is in the passage. Amounts are shown as printed, before the report&rsquo;s scale is applied.
        </>
      }
    >
      {warnings.length > 0 && (
        <div className="mb-4 max-w-[78ch] space-y-2">
          {warnings.map((warning) => (
            <Notice key={`${warning.code}-${warning.period ?? ""}-${warning.line ?? ""}`} tone="warning">
              {warning.period ? `${warning.period}: ` : ""}
              {warning.message}
            </Notice>
          ))}
        </div>
      )}

      <form onSubmit={submit} noValidate className="mb-5 border-t border-rule pt-3">
        {problem && (
          <div id="open-problem" className="mb-3 max-w-[60rem]">
            <Notice tone="error">{PROBLEM[problem]}</Notice>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div>
            <label htmlFor="upload-name" className="mb-1 block text-note text-ink-2">
              Company name
            </label>
            <input
              id="upload-name"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setProblem(null);
              }}
              maxLength={80}
              aria-invalid={problem === "name" || undefined}
              aria-describedby={problem === "name" ? "open-problem" : undefined}
              className="h-7 w-[20rem] max-w-full rounded-control border border-field-border bg-paper px-2 text-ink aria-invalid:border-error aria-invalid:bg-error-tint"
            />
          </div>
          <div>
            <label htmlFor="upload-ticker" className="mb-1 block text-note text-ink-2">
              Ticker or short name <span className="text-ink-3">· {checked.ticker ? "as printed in the report" : "none printed; made from the name"}</span>
            </label>
            <input
              id="upload-ticker"
              value={ticker}
              onChange={(event) => {
                setTicker(event.target.value.toUpperCase());
                setProblem(null);
              }}
              maxLength={8}
              autoCapitalize="characters"
              spellCheck={false}
              aria-invalid={problem === "ticker" || undefined}
              aria-describedby={problem === "ticker" ? "open-problem" : undefined}
              className="h-7 w-[8rem] rounded-control border border-field-border bg-paper px-2 text-ink uppercase aria-invalid:border-error aria-invalid:bg-error-tint"
            />
          </div>
          <div>
            <label htmlFor="upload-shares" className="mb-1 block text-note text-ink-2">
              Diluted shares <span className="text-ink-3">· millions, {read.notional ? "none stated in the report" : "as read from the report"}</span>
            </label>
            <input
              id="upload-shares"
              value={shares}
              inputMode="decimal"
              placeholder={read.notional ? "1 (notional)" : undefined}
              onChange={(event) => {
                setShares(event.target.value);
                setProblem(null);
              }}
              aria-invalid={problem === "shares" || undefined}
              aria-describedby={problem === "shares" ? "open-problem shares-help" : "shares-help"}
              className="figures h-7 w-[8rem] rounded-control border border-field-border bg-paper px-2 text-right text-ink placeholder:text-ink-3 aria-invalid:border-error aria-invalid:bg-error-tint"
            />
          </div>
          <TextButton submit disabled={opening}>
            {opening ? "Opening the workspace" : "Open the workspace"}
          </TextButton>
          {onAgain && <TextButton onClick={onAgain}>Read another report</TextButton>}
        </div>
        <p id="shares-help" className="mt-2 max-w-[78ch] text-note text-ink-3">
          The workspace opens on the figures that were found, with no share price: type one into the company bar if the company is listed. For a
          private company, enter the diluted share count from its cap table, or leave it empty to use 1 million notional shares, so that every value
          per share reads as the equity value in millions. Peers start from the saved set nearest the industry the report describes, where there is one; change them on Comps.
        </p>
      </form>

      {checked.notes && <p className="mb-3 max-w-[78ch] text-ink-2">Note from the reading: {checked.notes}</p>}
      <ReportReview checked={checked} />
    </Exhibit>
  );
}

function Recent({ entries }: { entries: UploadEntry[] }) {
  if (entries.length === 0) return null;
  return (
    <Exhibit title={`${entries.length === 1 ? "One report" : `${entries.length} reports`} read in this browser`} source="Kept in this browser only. The six most recent are kept.">
      <ul className="grid max-w-[60rem] grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-x-8">
        {entries.map((entry) => (
          <li key={entry.id} className="border-b border-rule">
            <Link href={`/upload/${entry.id}`} className="grid min-h-8 grid-cols-[4.5rem_1fr] items-center gap-2 py-1 hover:bg-panel">
              <span className="font-semibold text-claret">{entry.ticker}</span>
              <span className="min-w-0">
                <span className="block truncate text-ink">{entry.name}</span>
                <span className="block truncate text-note text-ink-3">
                  {entry.years} · {entry.fileName}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Exhibit>
  );
}

const HOW: { claim: string; evidence: string }[] = [
  {
    claim: "What Claude reads",
    evidence:
      "The consolidated income statement, balance sheet and cash flow statement, for every full year the report prints, each figure with the row it was read from. Claude records printed figures only; it computes none.",
  },
  {
    claim: "What the app checks",
    evidence:
      "That each row is in the report's own text and holds the figure, and then that the balance sheet balances and the cash flow adds up. A figure that fails is left out of the workspace and shown struck through, with the reason.",
  },
  {
    claim: "What opens",
    evidence:
      "The full workspace on the figures that were found: statements, comps, precedents, DCF, LBO and memo, each figure traced to its page and passage. There is no market price for it; type one into the company bar.",
  },
  {
    claim: "What it cannot read",
    evidence:
      "Scanned reports with no text layer, figures written in the European form (1.234,5), and files over 40 MB. Amounts stay in the report's currency and are labelled in it; they are not converted. A private company with no share count is valued on 1 million notional shares unless you enter its count.",
  },
];

/** How a report is read and checked, and what cannot be read, as a ledger of plain sentences. */
function HowItWorks() {
  return (
    <Exhibit title="Every figure is checked against the report before it is used" source="Source: the app's code; the reading and the checks run on this app's server.">
      <table className="w-full max-w-[60rem] border-t border-ink text-left">
        <caption className="sr-only">How a report is read and checked</caption>
        <tbody className="[&>tr]:border-b [&>tr]:border-rule">
          {HOW.map((row) => (
            <tr key={row.claim} className="align-top">
              <th scope="row" className="w-[17rem] py-2 pr-6 font-semibold text-ink max-[47.5rem]:block max-[47.5rem]:w-auto max-[47.5rem]:pb-0">
                {row.claim}
              </th>
              <td className="py-2 text-ink-2 [text-wrap:pretty] max-[47.5rem]:block max-[47.5rem]:pt-0.5">{row.evidence}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Exhibit>
  );
}

type Phase = { kind: "choose" } | { kind: "reading"; file: File; started: number } | { kind: "review"; reading: Reading } | { kind: "example-missing" };

/**
 * Any public company, from its own annual report: the analyst uploads the
 * report, Claude reads the three statements out of it on the server, the app
 * checks every figure against the report's text, and the workspace opens on
 * the figures that were found.
 */
export function UploadFlow() {
  const status = useAiStatus();
  const router = useRouter();
  const inputId = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "choose" });
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [now, setNow] = useState(0);
  const recentText = useSyncExternalStore(onUploadsChange, uploadsText, () => "");
  const recent = useMemo(() => listUploads(recentText), [recentText]);

  // With no key, the saved reading of a real report stands in for an upload.
  useEffect(() => {
    if (status.configured !== false) return;
    let live = true;
    fetch("/api/report/example")
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status));
        return (await response.json()) as Reading;
      })
      .then((reading) => {
        if (live) setPhase({ kind: "review", reading });
      })
      .catch(() => {
        if (live) setPhase({ kind: "example-missing" });
      });
    return () => {
      live = false;
    };
  }, [status.configured]);

  // The clock ticks while Claude reads; the time shown is measured from when the file was sent.
  const reading = phase.kind === "reading" ? phase : null;
  useEffect(() => {
    if (!reading) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [reading]);
  const elapsed = reading ? Math.max(0, Math.floor((now - reading.started) / 1000)) : 0;

  const read = async (file: File): Promise<void> => {
    setProblem(null);
    if (!KNOWN.test(file.name)) {
      setProblem(`${file.name} is not a file the app can read. Upload the report as a PDF, a web page (HTML), an Excel workbook (.xlsx) or a CSV file.`);
      return;
    }
    if (file.size > MAX_BYTES) {
      setProblem(`${file.name} is ${size(file.size)}; the limit is 40 MB. Upload the annual report itself, or the financial statements section of it.`);
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: "reading", file, started: Date.now() });
    try {
      let request: RequestInit;
      if (file.size > SEND_AS_FILE_BYTES) {
        // Too large to send as it is: the browser reads the text and sends the parts the app reads.
        let reading;
        try {
          reading = await readInBrowser(file, controller.signal);
        } catch (error) {
          if (controller.signal.aborted) {
            setPhase({ kind: "choose" });
            return;
          }
          setProblem(error instanceof UnreadableReportError ? error.message : "The file could not be read in this browser. Try again, or upload the financial statements section of the report.");
          setPhase({ kind: "choose" });
          return;
        }
        if (controller.signal.aborted) {
          setPhase({ kind: "choose" });
          return;
        }
        request = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(reading), signal: controller.signal };
      } else {
        const form = new FormData();
        form.append("report", file);
        request = { method: "POST", body: form, signal: controller.signal };
      }
      const response = await fetch("/api/report/read", request);
      const body = (await response.json().catch(() => ({}))) as Partial<Reading> & { error?: string };
      if (response.ok && body.checked && body.workspace && body.report) {
        setPhase({ kind: "review", reading: body as Reading });
      } else {
        setProblem(
          response.status === 413
            ? "The file is larger than this server accepts. Upload the financial statements section of the report, or a smaller copy of it."
            : (body.error ?? "The report could not be read. Try again."),
        );
        setPhase({ kind: "choose" });
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setProblem("The server could not be reached, or stopped answering. Check the connection and try again.");
      }
      setPhase({ kind: "choose" });
    } finally {
      abortRef.current = null;
    }
  };

  const stop = (): void => abortRef.current?.abort();

  const [opening, setOpening] = useState(false);
  const open = async (result: Reading, name: string, ticker: string, sharesMillions: number | null): Promise<void> => {
    setProblem(null);
    let built = result.workspace;
    // A share count the analyst typed means building the workspace again on it: the app's own arithmetic, no model call.
    if (sharesMillions !== null) {
      setOpening(true);
      try {
        const response = await fetch("/api/report/open", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ checked: result.checked, report: result.report, readAt: result.workspace.company.source.retrievedAt, shares: sharesMillions * 1_000_000 }),
        });
        const body = (await response.json().catch(() => ({}))) as { workspace?: WorkspaceData; error?: string };
        if (!response.ok || !body.workspace) {
          setProblem(body.error ?? "The workspace could not be built on that share count. Try again.");
          setOpening(false);
          return;
        }
        built = body.workspace;
      } catch {
        setProblem("The server could not be reached. Check the connection and try again.");
        setOpening(false);
        return;
      }
    }
    const company = built.company;
    const workspace: WorkspaceData = { ...built, company: { ...company, identity: { ...company.identity, name, ticker } } };
    const id = result.savedOn ? "example" : newUploadId();
    const saved = saveUpload({
      id,
      name,
      ticker,
      fileName: result.report.fileName,
      years: yearsRead(result.checked),
      savedAt: new Date().toISOString(),
      example: Boolean(result.savedOn) || undefined,
      workspace,
    });
    if (!saved) {
      setProblem("This browser has no room left to keep the workspace. Clear this site's stored data and try again.");
      setOpening(false);
      return;
    }
    router.push(`/upload/${id}`);
  };

  const onDrop = (event: DragEvent): void => {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file && phase.kind === "choose") void read(file);
  };

  const heading = (
    <header className="mb-6 max-w-[68ch]">
      <h1 className="text-title leading-tight font-semibold text-balance max-[47.5rem]:text-head">Value any company from its financial statements</h1>
      <p className="mt-2 text-lead text-ink-2 [text-wrap:pretty]">
        Upload any company&rsquo;s accounts: a listed company&rsquo;s annual report or 10-K from any exchange, or a private company&rsquo;s
        filed or audited accounts. Claude reads the income statement, balance sheet and cash flow statement out of it; the app then checks every
        figure against the document&rsquo;s own text, and opens the full workspace on the figures it found, each traced to its page and passage.
      </p>
    </header>
  );

  if (status.configured === false || (phase.kind === "review" && phase.reading.savedOn)) {
    return (
      <>
        {heading}
        <div className="mb-6 max-w-[78ch]">
          <Notice>
            Reading a company&rsquo;s accounts uses Claude, and this copy of the app has no Anthropic API key, so it cannot read an upload.{" "}
            {phase.kind === "review"
              ? "Below is a saved reading of a real annual report, made the same way, and it opens into a workspace like any upload."
              : phase.kind === "example-missing"
                ? "Run the app with a key to read reports; companies that file with the SEC open from the search without one."
                : "Loading the saved example."}
          </Notice>
        </div>
        {problem && (
          <div className="mb-3 max-w-[60rem]">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        {phase.kind === "review" && (
          <Review reading={phase.reading} opening={opening} onOpen={(name, ticker, shares) => void open(phase.reading, name, ticker, shares)} />
        )}
        <Recent entries={recent} />
        <HowItWorks />
      </>
    );
  }

  if (phase.kind === "review") {
    return (
      <>
        {problem && (
          <div className="mb-3 max-w-[60rem]">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        <Review
          reading={phase.reading}
          opening={opening}
          onOpen={(name, ticker, shares) => void open(phase.reading, name, ticker, shares)}
          onAgain={() => {
            setPhase({ kind: "choose" });
            setProblem(null);
          }}
        />
        <p role="status" aria-live="polite" className="sr-only">
          The reading is back: {phase.reading.checked.verified} of {phase.reading.checked.figures} figures found in the report.
        </p>
      </>
    );
  }

  const busy = phase.kind === "reading";
  return (
    <>
      {heading}
      {problem && (
        <div id="upload-problem" className="mb-3 max-w-[60rem]">
          <Notice tone="error">{problem}</Notice>
        </div>
      )}
      <div
        onDragOver={(event) => {
          event.preventDefault();
          if (!busy) setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        aria-busy={busy}
        className={`max-w-[60rem] rounded-control border border-dashed px-5 py-6 ${over ? "border-claret bg-claret-tint" : "border-field-border bg-paper"}`}
      >
        <input
          ref={fileRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          // Opened by the "Choose the report" button and by a drop, not by Tab: one stop, and it has a name.
          tabIndex={-1}
          aria-label="Report file to upload"
          disabled={busy || status.configured !== true}
          aria-describedby={problem ? "upload-problem upload-help" : "upload-help"}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void read(file);
          }}
        />
        {busy ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="font-semibold text-ink">
              Reading {reading!.file.name} <span className="font-normal text-ink-2">· {size(reading!.file.size)}</span>
            </p>
            <p className="figures text-ink-2" aria-hidden>
              {clock(elapsed)}
            </p>
            <TextButton onClick={stop}>Stop reading</TextButton>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <TextButton onClick={() => fileRef.current?.click()} disabled={status.configured !== true}>
              Choose the report
            </TextButton>
            <p className="text-ink-2">or drop the file here.</p>
          </div>
        )}
        <p id="upload-help" className="mt-3 text-note text-ink-3">
          A PDF, a web page (HTML), an Excel workbook or a CSV file, up to 40 MB. Scanned reports without a text layer cannot be read. The file is sent
          to Claude through this app&rsquo;s server and is not kept there; a file over 4 MB is read in this browser and only its text is sent. The
          workspace built on it is kept in this browser only.
          {status.reportsPerVisitor !== null && (
            <> This copy of the app reads up to {status.reportsPerVisitor} reports a day for each visitor.</>
          )}
        </p>
      </div>
      <p role="status" aria-live="polite" className={busy ? "mt-3 max-w-[78ch] text-ink-2" : "sr-only"}>
        {busy
          ? "Claude is finding the three statements and reading every line of them. A long annual report takes one to three minutes."
          : ""}
      </p>
      <div className="mt-10">
        <Recent entries={recent} />
        <HowItWorks />
      </div>
    </>
  );
}
