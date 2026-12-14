"use client";

import { fetchPeer } from "@/data/marketStatus";

import { X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetColumn, type SheetRow } from "@/components/ui/Sheet";
import { partsFamily } from "@/workspace/kinds/parts";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { multiple, perShare } from "@/workspace/format";
import { lower, possessive, termWords } from "./cells";
import { benchmarkTables, crossCheckNotes, crossCheckRows, foldedPeers, IMPLIED_COLUMNS, PEER_UNIT, peerOutlierNotes, peerTableFor, peerTableRows } from "./tables";
import { priceLine, useParts, usePeerEdit } from "./useParts";

const PEERS_TABLE = "parts-comps-peers";

/** A benchmark group's table: a long group (Berkshire's 25 utilities) opens on its first peers, every one a tap away. */
function BenchmarkSheet({ id, caption, columns, rows }: { id: string; caption: string; columns: SheetColumn[]; rows: SheetRow[] }) {
  const [all, setAll] = useState(false);
  const folded = foldedPeers(rows);
  const total = rows.filter((row) => row.logo).length;
  return (
    <>
      <Sheet compact id={id} caption={caption} columns={columns} rows={all ? rows : folded.rows} />
      {folded.hidden > 0 && (
        <div className="mt-2">
          <TextButton onClick={() => setAll((open) => !open)}>{all ? "Show the first 8" : `Show all ${total}`}</TextButton>
        </div>
      )}
    </>
  );
}

/**
 * Comparables for a sum of the parts: the peers each part's multiple is read from (with their figures, sources and
 * dates), then the company's own multiples against the other managers' as a cross-check, with peers to add or take out.
 */
export function PartsComps() {
  const { company, quote, results, context, peerCandidates, sources } = useParts();
  const ticker = company.identity.ticker;
  const name = company.identity.name;
  const changes = usePeerEdit();
  const peerFigures = context.reference.peerFigures;
  const benchmarks = useMemo(() => benchmarkTables(results, context.reference.benchmarks), [results, context.reference.benchmarks]);
  const peerRows = useMemo(() => peerTableRows(results, peerFigures, name, quote), [results, peerFigures, name, quote]);
  const cross = useMemo(() => crossCheckRows(results), [results]);
  const [choice, setChoice] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const c = results.crossCheck;
  const inUse = new Set(c.peers.map((peer) => peer.ticker.toUpperCase()));
  const offered = peerCandidates.filter((candidate) => !inUse.has(candidate.ticker.toUpperCase()) && candidate.ticker !== ticker && partsFamily(candidate.ticker, candidate.group) === results.family);

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const symbol = choice.trim().toUpperCase();
    if (!symbol) return setProblem("Choose a company to add.");
    setLoading(symbol);
    setProblem(null);
    try {
      const response = await fetchPeer(`/api/kind-peer/${encodeURIComponent(symbol)}?kind=parts`, sources.marketID);
      const body = (await response.json()) as { peer?: KindPeerFigures; error?: string };
      if (response.ok && body.peer) {
        changes.add(body.peer);
        setChoice("");
      } else setProblem(body.error ?? `${symbol} could not be added.`);
    } catch {
      setProblem("The server could not be reached. Check the connection and try again.");
    } finally {
      setLoading(null);
    }
  };

  const rows: SheetRow[] = peerRows.map((row) =>
    row.key === "own" || row.key === "median"
      ? row
      : {
          ...row,
          labelExtra: (
            <button
              type="button"
              onClick={() => changes.remove(row.key)}
              aria-label={`Remove ${row.label} from the peers`}
              title="Remove from the peers"
              className="grid size-5 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-panel-strong hover:text-ink"
            >
              <X aria-hidden size={12} strokeWidth={2} />
            </button>
          ),
        },
  );

  const peerTable = peerTableFor(results.family, rows);
  const changed = changes.added.length > 0 || changes.removed.length > 0;
  const filings = `each company's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}, at its saved share price`;
  const lead = benchmarks[0];
  const crossTitle = c.range
    ? `The other managers' ${c.label.replace(/ \/ /g, "/")} of ${multiple(c.range.statistics.lowerQuartile, 1)} to ${multiple(c.range.statistics.upperQuartile, 1)} puts ${name} at ${perShare(c.range.low)} to ${perShare(c.range.high)} a share${results.headline.perShare === null ? "" : `, against ${perShare(results.headline.perShare)} for its parts`}`
    : results.family === "conglomerate"
      ? `${possessive(name)} price to book is ${multiple(c.own.priceToBook ?? null, 2)}; there is no peer range to set against it`
      : `${c.peers.length} of the 3 managers a cross-check needs have a ${c.label.replace(/ \/ /g, "/")}`;

  return (
    <>
      {lead ? (
        <Exhibit
          lead
          id={lead.id}
          title={lead.title}
          descriptionSummary="Where the multiples come from"
          description={`Each part valued on a multiple takes it from the peers below: their figures are their own, from their filings, at the saved share price on the date shown. ${lead.description} ${termWords(results)}`}
          source={`Source: ${filings}. The settings in use are on the Sum of the parts tab.`}
        >
          <div className="max-w-[36rem]">
            <BenchmarkSheet id={lead.id} caption={`The peers ${lead.parts.join(", ")} ${lead.parts.length === 1 ? "is" : "are"} valued on`} columns={lead.columns} rows={lead.rows} />
          </div>
        </Exhibit>
      ) : (
        <Exhibit lead title={`No part of ${possessive(name)} is valued on a peer multiple`} source="Source: the parts on the Sum of the parts tab.">
          <p className="max-w-[60ch] text-ink-2">Every part is valued at book, at market or at face: no peer group sets a multiple.</p>
        </Exhibit>
      )}

      {benchmarks.slice(1).map((table) => (
        <Exhibit key={table.id} id={table.id} title={table.title} description={table.description} source={`Source: ${filings}.`}>
          <div className="max-w-[36rem]">
            <BenchmarkSheet id={table.id} caption={`The peers ${table.parts.join(", ")} ${table.parts.length === 1 ? "is" : "are"} valued on`} columns={table.columns} rows={table.rows} />
          </div>
        </Exhibit>
      ))}

      <Exhibit
        id="parts-comps-cross"
        title={crossTitle}
        description={
          results.family === "conglomerate" && !c.range
            ? "The cross-check: the company's own multiples at its share price, beside the sum of the parts. It does not move it."
            : `The cross-check: ${lower(c.note)} It is shown beside the sum of the parts and does not move it.`
        }
        notes={crossCheckNotes(results)}
        source={`Source: the peer table below, applied to ${possessive(name)} own figures.${priceLine(quote)}`}
      >
        {changed && (
          <div className="mb-3 max-w-[78ch]">
            <Notice action={<TextButton onClick={changes.reset}>Restore the starting peers</TextButton>}>
              The peers here differ from the starting set{changes.added.length ? `: ${changes.added.map((p) => p.ticker).join(", ")} added` : ""}
              {changes.removed.length ? `${changes.added.length ? ";" : ":"} ${changes.removed.join(", ")} taken out` : ""}. The cross-check, the Overview and the workbook use them; Undo or the button above puts the starting peers back.
            </Notice>
          </div>
        )}
        <div className="max-w-[48rem]">
          <Sheet id="parts-comps-cross" caption="The cross-check against the sum of the parts" columns={IMPLIED_COLUMNS} rows={cross} />
        </div>
      </Exhibit>

      <Exhibit
        id={PEERS_TABLE}
        title={
          c.peers.length
            ? `${c.peers.length} ${c.peers.length === 1 ? "peer" : "peers"}${changed ? "" : ", the starting set,"} beside ${possessive(name)} own multiples`
            : `${possessive(name)} own multiples at its share price`
        }
        description="The company's own figures at its share price, and the other saved companies valued as the sum of their parts, each at its saved price. Each median is over the peers with that figure, counted beneath it. Peers are yours to add or take out."
        notes={peerOutlierNotes(results).map(({ mark, text }) => ({ mark, text }))}
        actions={
          offered.length > 0 || c.peers.length > 0 ? (
            <form onSubmit={add} className="flex flex-wrap items-center gap-2">
              <label htmlFor="parts-add-peer" className="text-ink-2">
                Add a peer
              </label>
              <select
                id="parts-add-peer"
                value={choice}
                onChange={(event) => {
                  setChoice(event.target.value);
                  setProblem(null);
                }}
                aria-invalid={problem !== null}
                aria-describedby={problem ? "parts-add-peer-problem" : undefined}
                className="h-7 max-w-[16rem] rounded-control border border-field-border bg-paper px-2 text-ink aria-invalid:border-error aria-invalid:bg-error-tint"
              >
                <option value="">{offered.length ? "Choose a company" : "No other company to add"}</option>
                {offered.map((candidate) => (
                  <option key={candidate.ticker} value={candidate.ticker}>
                    {candidate.ticker} · {candidate.name}
                  </option>
                ))}
              </select>
              <TextButton submit disabled={loading !== null || offered.length === 0}>
                {loading ? `Adding ${loading}` : "Add"}
              </TextButton>
            </form>
          ) : undefined
        }
        source={`Source: ${filings}. Peers' prices in US dollars.`}
      >
        {problem && (
          <div id="parts-add-peer-problem" className="mb-3 max-w-[78ch]">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        {results.family === "conglomerate" && c.peers.length === 0 && (
          <div className="mb-3 max-w-[78ch]">
            <Notice>{c.note} Each of its businesses is set against its own peers above instead.</Notice>
          </div>
        )}
        <Sheet startAtEnd id={PEERS_TABLE} caption="Peers and their multiples" unit={PEER_UNIT} columns={peerTable.columns} rows={peerTable.rows} />
      </Exhibit>
    </>
  );
}
