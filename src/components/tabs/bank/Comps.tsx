"use client";

import { fetchPeer } from "@/data/marketStatus";

import { X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { median } from "@/engines/equity";
import { tangibleBookComparable } from "@/workspace/kinds/bank";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { multiple, perShare, percent } from "@/workspace/format";
import { RegressionChart } from "./RegressionChart";
import { bankCompsView, compsImpliedRows, IMPLIED_COLUMNS, PEER_COLUMNS, peerTableRows, possessive } from "./tables";
import { priceLine, useBank, usePeerEdit } from "./useBank";

const PEERS_TABLE = "bank-comps-peers";

/** Trading comparables for a bank: P/TBV on ROTCE across the peers, and P/TBV, P/E, P/B and the dividend yield. */
export function BankComps() {
  const { company, quote, results, context, peerCandidates, sources } = useBank();
  const ticker = company.identity.ticker;
  const name = company.identity.name;
  const changes = usePeerEdit();
  // The context's peers are the set in use: the provider has applied the reader's edits.
  const view = useMemo(() => bankCompsView(results, context.reference.peerFigures, [], []), [results, context]);
  const implied = useMemo(() => compsImpliedRows(view, results), [view, results]);
  const peerRows = useMemo(() => peerTableRows(view, results, name, quote), [view, results, name, quote]);
  const [choice, setChoice] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const inUse = new Set(view.peers.map((peer) => peer.ticker.toUpperCase()));
  const offered = peerCandidates.filter((candidate) => !inUse.has(candidate.ticker.toUpperCase()) && candidate.ticker !== ticker);

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const symbol = choice.trim().toUpperCase();
    if (!symbol) return setProblem("Choose a bank to add.");
    setLoading(symbol);
    setProblem(null);
    try {
      const response = await fetchPeer(`/api/kind-peer/${encodeURIComponent(symbol)}?kind=bank`, sources.marketID);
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
    row.key === "own" || row.key === "median" || row.key === "gap"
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

  const line = view.line;
  const ownPtbv = view.own.priceToTangibleBook ?? null;
  const title = line?.perShare
    ? `On its peers' line of P/TBV against ROTCE, ${possessive(name)} ${percent(line.x)} ROTCE is worth ${multiple(line.fitted, 2)} tangible book, ${perShare(line.perShare.mid)} a share${ownPtbv !== null ? `; it trades at ${multiple(ownPtbv, 2)}` : ""}`
    : view.ranges.priceEarnings
      ? `Peers trade at a median ${multiple(view.ranges.priceEarnings.statistics.median)} earnings, which puts ${name} at ${perShare(view.ranges.priceEarnings.low)} to ${perShare(view.ranges.priceEarnings.high)} a share`
      : view.peers.length < 3
        ? `${view.peers.length} of the 3 peers a range needs are chosen for ${name}`
        : `The peers' multiples cannot be applied to ${possessive(name)} figures`;
  const medianPtbv = median(
    view.peers
      .filter((peer) => tangibleBookComparable(peer.ticker))
      .map((peer) => peer.figures.priceToTangibleBook)
      .filter((v): v is number => typeof v === "number" && Number.isFinite(v)),
  );
  const changed = changes.added.length > 0 || changes.removed.length > 0;
  const filings = `each bank's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}, at its saved share price`;

  return (
    <>
      <Exhibit
        lead
        title={title}
        description="The P/TBV the peers' line of P/TBV against ROTCE gives at this bank's ROTCE, and each multiple's quartiles across the peers, applied to this bank's own tangible book, earnings and book per share."
        source={`Source: the peer table below, applied to ${possessive(name)} latest twelve months.${priceLine(quote)}`}
      >
        {changed && (
          <div className="mb-3 max-w-[78ch]">
            <Notice
              action={
                <TextButton onClick={changes.reset}>Restore the starting peers</TextButton>
              }
            >
              The peers here differ from the starting set{changes.added.length ? `: ${changes.added.map((p) => p.ticker).join(", ")} added` : ""}
              {changes.removed.length ? `${changes.added.length ? ";" : ":"} ${changes.removed.join(", ")} taken out` : ""}. The headline, every view and the workbook use them; Undo or the button above puts the starting peers back.
            </Notice>
          </div>
        )}
        {implied.length > 0 ? (
          <div className="max-w-[48rem]">
            <Sheet id="bank-comps-implied" caption="Value implied by the peers' multiples" columns={IMPLIED_COLUMNS} rows={implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">At least three peers with a share price, and four for the line, are needed. Add peers below.</p>
        )}
      </Exhibit>

      <Exhibit
        id="bank-comps-line"
        title={
          line
            ? `Across ${line.fit.points.length} peers, each point of ROTCE is worth ${multiple(Math.abs(line.fit.slope) / 100, 2)} ${line.fit.slope >= 0 ? "more" : "less"} tangible book, and the line explains ${percent(line.fit.rSquared, 0)} of the spread in P/TBV${line.residual !== null ? `; ${company.identity.ticker} trades ${multiple(Math.abs(line.residual), 2)} ${line.residual >= 0 ? "above" : "below"} the line` : ""}`
            : "Too few peers have both a P/TBV and a ROTCE for a line: four are needed"
        }
        description="A bank's multiple of tangible book is earned by the return it makes on it. Select a point to see its figures in the peer table."
        source={`Source: ${filings}. The line is the line of best fit of P/TBV on ROTCE through the peers; ${company.identity.ticker} is not in the fit.`}
      >
        <div className="max-w-[52rem]">
          <RegressionChart view={view} ticker={company.identity.ticker} own={{ x: results.figures?.rotce.returnOnBook ?? null, y: ownPtbv }} tableId={PEERS_TABLE} />
        </div>
      </Exhibit>

      <Exhibit
        id="bank-comps-peers"
        title={
          medianPtbv !== null
            ? `${view.peers.length} ${view.peers.length === 1 ? "peer" : "peers"}${changed ? "" : ", the starting set,"} trade at a median ${multiple(medianPtbv, 2)} tangible book${view.dividendYield.median !== null ? ` and yield ${percent(view.dividendYield.median)}` : ""}`
            : `${view.peers.length} ${view.peers.length === 1 ? "peer is" : "peers are"} chosen; none has a P/TBV`
        }
        description="Peers are yours to choose from the other saved banks. Each row's figures are its own, from its filings, at its saved share price."
        actions={
          <form onSubmit={add} className="flex flex-wrap items-center gap-2">
            <label htmlFor="bank-add-peer" className="text-ink-2">
              Add a peer
            </label>
            <select
              id="bank-add-peer"
              value={choice}
              onChange={(event) => {
                setChoice(event.target.value);
                setProblem(null);
              }}
              aria-invalid={problem !== null}
              aria-describedby={problem ? "bank-add-peer-problem" : undefined}
              className="h-7 max-w-[16rem] rounded-control border border-field-border bg-paper px-2 text-ink aria-invalid:border-error aria-invalid:bg-error-tint"
            >
              <option value="">Choose a bank</option>
              {offered.map((candidate) => (
                <option key={candidate.ticker} value={candidate.ticker}>
                  {candidate.ticker} · {candidate.name}
                </option>
              ))}
            </select>
            <TextButton submit disabled={loading !== null}>
              {loading ? `Adding ${loading}` : "Add"}
            </TextButton>
          </form>
        }
        source={`Source: ${filings}. Peers' prices in US dollars.`}
      >
        {problem && (
          <div id="bank-add-peer-problem" className="mb-3 max-w-[78ch]">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        <Sheet startAtEnd id={PEERS_TABLE} caption="Peers and their multiples" unit="$ per share; multiples" columns={PEER_COLUMNS} rows={rows} />
      </Exhibit>
    </>
  );
}
