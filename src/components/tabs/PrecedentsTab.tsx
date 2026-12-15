"use client";

import { X } from "lucide-react";
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { savedExtraction } from "@/ai/saved";
import { ExtractDeal, readerTitle, useReaderAnswer } from "@/components/ai/ExtractDeal";
import { useAiStatus } from "@/components/ai/useAiStatus";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import type { ExhibitNote } from "@/workspace/caveats";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { dealStatus, includedInPrecedents, MINIMUM_DEALS } from "@/engines/precedents/engine";
import { libraryDealsFor, libraryDealsIn, libraryTicker, PRECEDENT_LIBRARY } from "@/data/precedents/library";
import { CONSIDERATION_LABEL, dealFromEntry, dealsFromCsv, dealsToCsv, SAMPLE_DEALS, type DealEntry } from "@/workspace/deals";
import { dollarsBeside, multiple, percent, perShare } from "@/workspace/format";
import { addDeals, clearDeals, removeDeal } from "@/workspace/store";
import { dealTable, precedentsImpliedTable } from "@/workspace/tables/relative";
import { DIAGNOSTIC_PRECEDENTS } from "@/workspace/valuationNotice";
import { useValuationLead } from "./useFootballField";

const EMPTY_ENTRY: DealEntry = { target: "", acquirer: "", announced: "", enterpriseValue: "", revenue: "", ebitda: "", premium: "", consideration: "cash", source: "" };

let dealCounter = 0;
/** An id for a deal made in this session. Called from event handlers only. */
const newDealId = (): string => {
  dealCounter += 1;
  return `deal-${Date.now().toString(36)}-${dealCounter}`;
};

const FIELD = "h-7 w-full rounded-control border border-field-border bg-paper px-2 text-ink placeholder:text-ink-3 aria-invalid:border-error aria-invalid:bg-error-tint";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-note text-ink-2">
        {label}
        {hint && <span className="text-ink-3"> · {hint}</span>}
      </span>
      {children}
    </label>
  );
}

/** Precedent transactions: the deals, what was paid in each, and what those prices make the company worth. */
/** Reference marks a to z, then aa, ab and on, so each deal's source keeps a mark of its own however many there are. */
const noteMark = (index: number): string => {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  return index < 26 ? letters[index]! : noteMark(Math.floor(index / 26) - 1) + letters[index % 26]!;
};

export function PrecedentsTab() {
  const { subject, precedents, previousPrecedents, store, quote, company } = useWorkspace();
  const aiStatus = useAiStatus();
  const reading = useReaderAnswer();
  const example = savedExtraction();
  const savedReading = example ? { checked: example.checked, savedOn: example.savedOn } : null;
  const deals = useWorkspaceState((state) => state.inputs.deals);
  // Withheld exactly as on the Overview and the DCF: the deals stay, what they imply for this company does not.
  const activeCase = useWorkspaceState((state) => state.inputs.activeCase);
  const { withheld } = useValuationLead(activeCase);
  const edit = store.getState().edit;
  const name = subject.name;

  const [entry, setEntry] = useState<DealEntry>(EMPTY_ENTRY);
  const [problems, setProblems] = useState<string[]>([]);
  const [problemFields, setProblemFields] = useState<(keyof DealEntry)[]>([]);
  const [imported, setImported] = useState<{ added: number; rejected: { line: number; problems: string[] }[]; error: string | null } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // How many sample deals the last entry or import took out of the table, to say so once.
  const [samplesRemoved, setSamplesRemoved] = useState(0);
  const sampleCount = deals.filter((deal) => deal.sample).length;
  // Real deals from the library: those in the company's own sector, or every sector when its own has too few.
  const library = useMemo(() => libraryDealsFor(company.identity.sic, company.identity.cik || null, MINIMUM_DEALS), [company.identity.sic, company.identity.cik]);
  const libraryScope = (library.narrowed ? library.group : library.sector).toLowerCase();
  // The company's own group had too few deals, so the sector's are offered: say they need sorting.
  const broadSector = !library.narrowed && library.group !== library.sector;
  const enoughInSector = library.deals.length >= MINIMUM_DEALS;
  const libraryChoice = enoughInSector ? library.deals : libraryDealsIn("all", company.identity.cik || null);
  const libraryLabel = enoughInSector ? `Load ${library.deals.length} real ${libraryScope} deals` : `Load all ${libraryChoice.length} real deals`;
  const libraryLoaded = deals.some((deal) => deal.id.startsWith("lib-"));
  const loadLibrary = (): void => {
    setSamplesRemoved(sampleCount);
    edit((current) => addDeals(current, libraryChoice));
  };

  const tables = useMemo(() => ({ implied: precedentsImpliedTable(precedents), deals: dealTable(precedents, edit) }), [precedents, edit]);
  const before = useMemo(
    () => (previousPrecedents ? { implied: precedentsImpliedTable(previousPrecedents), deals: dealTable(previousPrecedents, edit) } : null),
    [previousPrecedents, edit],
  );

  // A deal that names where its terms come from carries a reference mark, with the source at the foot of the exhibit.
  const byId = new Map(precedents.deals.map((deal) => [deal.id, deal]));
  const eligibleCount = precedents.deals.filter(includedInPrecedents).length;
  const sourceNotes: ExhibitNote[] = [];
  const dealRows: SheetRow[] = tables.deals.rows.map((row) => {
    const deal = byId.get(row.key);
    if (!deal) return row;
    let marks: string[] | undefined;
    if (deal.source) {
      const mark = noteMark(sourceNotes.length);
      const outcome = deal.outcome;
      const evidence = outcome?.date ? ` ${dealStatus(deal)} ${outcome.reported ? "by " : ""}${outcome.date}. ${outcome.source ?? ""}` : "";
      sourceNotes.push({ mark, text: `${deal.target} · ${deal.source}${evidence}` });
      marks = [mark];
    }
    // A library deal shows its target's logo; any other, its initial, so the names stay in line.
    const ticker = libraryTicker(deal.id) ?? "";
    return {
      ...row,
      marks,
      logo: { ticker, name: deal.target },
      labelExtra: (
        <>
          <button
            type="button"
            onClick={() => edit((current) => removeDeal(current, deal.id))}
            aria-label={`Remove the ${deal.target} deal`}
            title="Remove this deal"
            className="grid size-5 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-panel-strong hover:text-ink"
          >
            <X aria-hidden size={12} strokeWidth={2} />
          </button>
        </>
      ),
    };
  });

  const allSample = deals.some((deal) => deal.sample);
  const headline = precedents.implied.find((range) => range.method === "evEbitda") ?? precedents.implied[0];
  const title = withheld && deals.length > 0 ? DIAGNOSTIC_PRECEDENTS :
    deals.length === 0
      ? `No precedent transactions are entered for ${name} yet`
      : headline
        ? allSample
          ? `${deals.length} sample deals are loaded to show the method; they are invented and say nothing about ${name}`
          : `The median offer of ${headline.method === "premium" ? `${percent(headline.applied.mid, 2)} premium` : `${multiple(headline.applied.mid, 2)} ${headline.method === "evRevenue" ? "revenue" : "EBITDA"}`} puts ${name} at ${perShare(headline.low)} to ${perShare(headline.high)} a share`
        : `${eligibleCount} eligible deals. Each method needs ${MINIMUM_DEALS} usable observations`;

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const result = dealFromEntry(entry, newDealId());
    if ("problems" in result) {
      setProblems(result.problems);
      setProblemFields(result.fields);
      return;
    }
    setSamplesRemoved(sampleCount);
    edit((current) => addDeals(current, [result.deal]));
    setEntry(EMPTY_ENTRY);
    setProblems([]);
    setProblemFields([]);
  };

  const importFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const result = dealsFromCsv(await file.text(), () => newDealId());
    if (result.deals.length > 0) {
      setSamplesRemoved(sampleCount);
      edit((current) => addDeals(current, result.deals));
    }
    setImported({ added: result.deals.length, rejected: result.rejected, error: result.error });
  };

  const download = (): void => {
    const url = URL.createObjectURL(new Blob([dealsToCsv(precedents.deals)], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${subject.ticker}-precedent-deals.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const set = (field: keyof DealEntry) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setEntry((current) => ({ ...current, [field]: event.target.value }));
    setProblems([]);
    setProblemFields([]);
  };
  /** Marks a field the last attempt found wrong, and ties it to the message that says why. */
  const wrong = (field: keyof DealEntry) =>
    problemFields.includes(field) ? ({ "aria-invalid": true, "aria-describedby": "add-deal-problems" } as const) : {};

  // With no deals there is nothing to value yet: one exhibit says so and holds the ways to start, rather than two empty ones.
  const empty = deals.length === 0;
  return (
    <>
      {!empty && (
      <Exhibit
        lead
        title={title}
        description={
          !withheld && tables.implied.rows.length > 0
            ? "Offer terms applied to this company at the lower quartile, median and upper quartile. Library calculations use completed acquisitions only."
            : undefined
        }
        source={withheld ? "Source: the deals below." : `Source: the deals below, applied to ${name}'s last twelve months${quote ? ` and a share price of ${perShare(quote.price)}` : ""}.`}
      >
        {allSample && (
          <div className="mb-3">
            <Notice tone="warning">
              These are sample deals: invented illustrations, not real transactions. The range they give shows how the
              method works and says nothing about {name}. Replace them with deals you have checked.
            </Notice>
          </div>
        )}
        {withheld ? (
          <div className="max-w-[78ch]">
            <Notice tone="warning">{withheld} The deals below are for reference and are not applied to this company&apos;s figures.</Notice>
          </div>
        ) : tables.implied.rows.length > 0 ? (
          <Sheet id="precedents-implied" caption="Value implied by the deals" columns={tables.implied.columns} rows={tables.implied.rows} previousRows={before?.implied.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">
            Enter at least {MINIMUM_DEALS} comparable acquisitions with their offer terms, revenue and EBITDA.
            {deals.length === 0 && " Or load real deals from the library, or the sample deals to see the method work."}
          </p>
        )}
        {!withheld && precedents.notes.length > 0 && (
          <ul className="mt-3 max-w-[78ch] space-y-1 text-ink-2">
            {precedents.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </Exhibit>
      )}

      <Exhibit
        lead={empty}
        title={
          empty
            ? `No deals yet for ${name}: load real ${enoughInSector ? `${libraryScope} ` : ""}deals from the library, enter your own, or import a CSV file`
            : `${deals.length} ${deals.length === 1 ? "deal" : "deals"}${allSample ? ", all samples" : ` · ${eligibleCount} eligible`}`
        }
        description={
          empty
            ? `Apply comparable offers to this company's revenue and EBITDA. Amounts in ${dollarsBeside(name)}.`
            : `Deals are in US dollars: ${dollarsBeside(name)}. Figures in blue can be edited in place.`
        }
        notes={sourceNotes}
        actions={
          <>
            {!libraryLoaded && <TextButton onClick={loadLibrary}>{libraryLabel}</TextButton>}
            {deals.length === 0 && <TextButton onClick={() => edit((current) => addDeals(current, SAMPLE_DEALS))}>Load the sample deals</TextButton>}
            <TextButton onClick={() => fileInput.current?.click()}>Import a CSV file</TextButton>
            <input ref={fileInput} type="file" accept=".csv,text/csv" onChange={importFile} className="sr-only" tabIndex={-1} aria-label="CSV file of deals to import" />
            {deals.length > 0 && <TextButton onClick={download}>Download as CSV</TextButton>}
            {deals.length > 0 && <TextButton onClick={() => edit(clearDeals)}>Remove all</TextButton>}
          </>
        }
        source={`Source: entered by hand, imported, or taken from the library of ${PRECEDENT_LIBRARY.deals.length} acquisitions read from SEC filings (each offer price checked against the announcement press release; revenue and net debt are the target's own last twelve months as filed before the deal; EBITDA is on the adjusted basis merger proxies use, before stock-based compensation and one-off items, and so is this company's when the deals are applied; premiums are over the one-day unaffected price). EBITDA multiples above 35x are marked NM and left out. A CSV file needs a first row naming its columns: target, acquirer, announced, enterprise_value_musd, revenue_musd, ebitda_musd, premium_pct, consideration, source.`}
      >
        {libraryLoaded && (broadSector || !enoughInSector) && (
          <div className="mb-3">
            <Notice tone="warning">
              The library has fewer than {MINIMUM_DEALS} {library.group.toLowerCase()} deals, so these are{" "}
              {enoughInSector ? `${library.sector.toLowerCase()} deals of every kind` : "deals from every sector"}. Remove any that
              do not resemble {name} before reading the range.
            </Notice>
          </div>
        )}
        {samplesRemoved > 0 && sampleCount === 0 && (
          <div className="mb-3">
            <Notice>
              The {samplesRemoved} sample deals were taken out when you added your own. The table holds samples or your
              own deals, never both, so that no range mixes invented figures with real ones. Undo brings them back.
            </Notice>
          </div>
        )}
        {imported && (
          <div className="mb-3 space-y-2">
            {imported.error ? (
              <Notice tone="error">{imported.error}</Notice>
            ) : (
              <Notice>
                {imported.added === 0 ? "No deals were added." : `Added ${imported.added} ${imported.added === 1 ? "deal" : "deals"}.`}
                {imported.rejected.length > 0 && ` ${imported.rejected.length} ${imported.rejected.length === 1 ? "row was" : "rows were"} skipped.`}
              </Notice>
            )}
            {imported.rejected.map((row) => (
              <Notice key={row.line} tone="warning">
                Line {row.line}: {row.problems.join(" ")}
              </Notice>
            ))}
          </div>
        )}
        {deals.length > 0 && (
          <div className="mb-6">
            <Sheet compact id="precedents-deals" caption="Precedent transactions" unit="$ in millions" columns={tables.deals.columns} rows={dealRows} previousRows={before?.deals.rows} />
          </div>
        )}

        <form onSubmit={submit} aria-label="Add a deal" className="max-w-[60rem]">
          <h3 className="mb-2 font-semibold">Add a deal</h3>
          {problems.length > 0 && (
            <div id="add-deal-problems" className="mb-3">
              <Notice tone="error">{problems.join(" ")}</Notice>
            </div>
          )}
          <div className="grid grid-cols-4 gap-x-4 gap-y-3 max-[73.75rem]:grid-cols-2 max-[47.5rem]:grid-cols-1">
            <Field label="Target">
              <input value={entry.target} onChange={set("target")} className={FIELD} {...wrong("target")} />
            </Field>
            <Field label="Acquirer">
              <input value={entry.acquirer} onChange={set("acquirer")} className={FIELD} />
            </Field>
            <Field label="Announced">
              <input type="date" value={entry.announced} onChange={set("announced")} className={FIELD} {...wrong("announced")} />
            </Field>
            <Field label="Consideration">
              <select value={entry.consideration} onChange={set("consideration")} className={FIELD}>
                {(Object.keys(CONSIDERATION_LABEL) as (keyof typeof CONSIDERATION_LABEL)[]).map((key) => (
                  <option key={key} value={key}>
                    {CONSIDERATION_LABEL[key]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Enterprise value" hint="$ millions">
              <input inputMode="decimal" value={entry.enterpriseValue} onChange={set("enterpriseValue")} className={`${FIELD} figures text-right`} {...wrong("enterpriseValue")} />
            </Field>
            <Field label="Target's revenue" hint="$ millions">
              <input inputMode="decimal" value={entry.revenue} onChange={set("revenue")} className={`${FIELD} figures text-right`} {...wrong("revenue")} />
            </Field>
            <Field label="Target's EBITDA" hint="$ millions">
              <input inputMode="decimal" value={entry.ebitda} onChange={set("ebitda")} className={`${FIELD} figures text-right`} {...wrong("ebitda")} />
            </Field>
            <Field label="Offer premium" hint="percent">
              <input inputMode="decimal" value={entry.premium} onChange={set("premium")} className={`${FIELD} figures text-right`} {...wrong("premium")} />
            </Field>
            <div className="col-span-3 max-[73.75rem]:col-span-2 max-[47.5rem]:col-span-1">
              <Field label="Where the terms come from" hint="a filing link or a note">
                <input value={entry.source} onChange={set("source")} className={FIELD} />
              </Field>
            </div>
            <div className="flex items-end">
              <TextButton submit>Add the deal</TextButton>
            </div>
          </div>
        </form>
      </Exhibit>

      <Exhibit
        title={
          readerTitle(reading, false) ??
          (aiStatus.configured === false
            ? (readerTitle(savedReading, true) ?? "Deals cannot be read from announcements in this copy of the app")
            : "Read deal terms from an announcement with AI")
        }
        description="Paste the press release or the summary of terms. The app checks each extracted figure against the passage it came from."
        source="The app sends your text to its AI provider through the server. On Dec 8, 2026, a test of six SEC-filed acquisition announcements matched all 58 fields."
      >
        <ExtractDeal
          onAdd={(deal) => {
            setSamplesRemoved(sampleCount);
            edit((current) => addDeals(current, [deal]));
          }}
        />
      </Exhibit>
    </>
  );
}
