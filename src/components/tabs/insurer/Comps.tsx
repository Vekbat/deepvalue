"use client";

import { fetchPeer } from "@/data/marketStatus";

import { X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { median } from "@/engines/equity";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { multiple, perShare, percent } from "@/workspace/format";
import { combinedRatioApplies } from "@/workspace/kinds/insurer";
import { BASIS_WORDS, possessive } from "./cells";
import { RegressionChart } from "./RegressionChart";
import { compsImpliedRows, IMPLIED_COLUMNS, PEER_COLUMNS, peerTableRows, regressionGeometry } from "./tables";
import { priceLine, useInsurer, usePeerEdit } from "./useInsurer";

const PEERS_TABLE = "insurer-comps-peers";

/** Trading comparables for an insurer: P/B on ROE across the peers (ex-AOCI for a life insurer), and P/B, P/E and the yield. */
export function InsurerComps() {
  const { company, quote, results, context, peerCandidates, sources } = useInsurer();
  const ticker = company.identity.ticker;
  const name = company.identity.name;
  const changes = usePeerEdit();
  // The context's peers are the set in use, and the results are valued on them: nothing is recomputed here.
  const peerFigures = context.reference.peerFigures;
  const implied = useMemo(() => compsImpliedRows(results), [results]);
  const peerRows = useMemo(() => peerTableRows(results, peerFigures, name, quote), [results, peerFigures, name, quote]);
  const geometry = useMemo(() => regressionGeometry(results), [results]);
  const [choice, setChoice] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);

  const basis = results.settings.equityBasis;
  const words = BASIS_WORDS[basis];
  const multipleKey = basis === "book" ? "priceToBook" : "priceToBookExAoci";
  const driverKey = basis === "book" ? "roe" : "roeExAoci";
  const multipleName = basis === "book" ? "P/B" : "P/B ex-AOCI";
  const peers = results.comps.peers;
  const inUse = new Set(peers.map((peer) => peer.ticker.toUpperCase()));
  const offered = peerCandidates.filter((candidate) => !inUse.has(candidate.ticker.toUpperCase()) && candidate.ticker !== ticker);

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const symbol = choice.trim().toUpperCase();
    if (!symbol) return setProblem("Choose an insurer to add.");
    setLoading(symbol);
    setProblem(null);
    try {
      const response = await fetchPeer(`/api/kind-peer/${encodeURIComponent(symbol)}?kind=insurer`, sources.marketID);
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

  const line = results.comps.pbOnRoe;
  const ownMultiple = results.comps.own[multipleKey] ?? null;
  const ownDriver = results.comps.own[driverKey] ?? null;
  const pe = results.comps.priceEarnings;
  const title = line?.perShare
    ? `On its peers' line of ${multipleName} against ${words.roe}, ${possessive(name)} ${percent(line.x)} ${words.roe} is worth ${multiple(line.fitted, 2)} ${words.short}, ${perShare(line.perShare.mid)} a share${ownMultiple !== null ? `; it trades at ${multiple(ownMultiple, 2)}` : ""}`
    : pe
      ? `Peers trade at a median ${multiple(pe.statistics.median)} earnings, which puts ${name} at ${perShare(pe.low)} to ${perShare(pe.high)} a share`
      : peers.length < 3
        ? `${peers.length} of the 3 peers a range needs are chosen for ${name}`
        : `The peers' multiples cannot be applied to ${possessive(name)} figures`;
  const medianMultiple = median(peers.map((peer) => peer.figures[multipleKey]).filter((v): v is number => typeof v === "number" && Number.isFinite(v)));
  const changed = changes.added.length > 0 || changes.removed.length > 0;
  const others = peers.filter((peer) => peer.kind !== "insurer").map((peer) => peer.ticker);
  const filings = `each insurer's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}, at its saved share price`;
  // A property and casualty set is read on last-twelve-month earnings and returns, a peak in this cycle (banker fix 1).
  const peakNote = combinedRatioApplies(results.family)
    ? " The peers' multiples and returns are on their last twelve months' earnings, a peak for property and casualty insurers in this cycle, so a range built on them reads high."
    : "";
  const lifeNote = basis === "bookExAoci" ? " A life insurer is read on book excluding AOCI on both axes: its AOCI moves with interest rates, not with what the business earns." : "";

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={`The ${multipleName} the peers' line against ${words.roe} gives at this insurer's ${words.roe}, and each multiple's quartiles across the peers, applied to this insurer's own book and earnings per share.${lifeNote}${peakNote}`}
        source={`Source: the peer table below, applied to ${possessive(name)} latest twelve months.${priceLine(quote)}`}
      >
        {changed && (
          <div className="mb-3 max-w-[78ch]">
            <Notice action={<TextButton onClick={changes.reset}>Restore the starting peers</TextButton>}>
              The peers here differ from the starting set{changes.added.length ? `: ${changes.added.map((p) => p.ticker).join(", ")} added` : ""}
              {changes.removed.length ? `${changes.added.length ? ";" : ":"} ${changes.removed.join(", ")} taken out` : ""}. The headline, every view and the workbook use them; Undo or the button above puts the starting peers back.
            </Notice>
          </div>
        )}
        {implied.length > 0 ? (
          <div className="max-w-[48rem]">
            <Sheet id="insurer-comps-implied" caption="Value implied by the peers' multiples" columns={IMPLIED_COLUMNS} rows={implied} />
          </div>
        ) : (
          <p className="max-w-[60ch] text-ink-2">At least three peers with a share price, and four for the line, are needed. Add peers below.</p>
        )}
      </Exhibit>

      <Exhibit
        id="insurer-comps-line"
        title={
          line
            ? `Across ${line.fit.points.length} peers, each point of ${words.roe} is worth ${multiple(Math.abs(line.fit.slope) / 100, 2)} ${line.fit.slope >= 0 ? "more" : "less"} ${words.short}, and the line explains ${percent(line.fit.rSquared, 0)} of the spread in ${multipleName}${line.residual !== null ? `; ${ticker} trades ${multiple(Math.abs(line.residual), 2)} ${line.residual >= 0 ? "above" : "below"} the line` : ""}`
            : `Too few peers have both a ${multipleName} and ${withRoe(words.roe)} for a line: four are needed`
        }
        description={`An insurer's multiple of book is earned by the return it makes on it. Select a point to see its figures in the peer table.`}
        source={`Source: ${filings}. The line is the line of best fit of ${multipleName} on ${words.roe} through the peers; ${ticker} is not in the fit.`}
      >
        <div className="max-w-[52rem]">
          <RegressionChart
            geometry={geometry}
            ticker={ticker}
            own={{ x: ownDriver, y: ownMultiple }}
            tableId={PEERS_TABLE}
            axes={{ x: words.roe, y: basis === "book" ? "price to book" : "price to book ex-AOCI", column: multipleKey }}
          />
        </div>
      </Exhibit>

      <Exhibit
        id="insurer-comps-peers"
        title={
          medianMultiple !== null
            ? `${peers.length} ${peers.length === 1 ? "peer" : "peers"}${changed ? "" : ", the starting set,"} trade at a median ${multiple(medianMultiple, 2)} ${words.short}${results.comps.dividendYield.median !== null ? ` and yield ${percent(results.comps.dividendYield.median)}` : ""}`
            : `${peers.length} ${peers.length === 1 ? "peer is" : "peers are"} chosen; none has a ${multipleName}`
        }
        description={`Peers are yours to choose from the other saved insurers. Each row's figures are its own, from its filings, at its saved share price.${others.length ? ` ${others.join(", ")} ${others.length === 1 ? "is not an insurer: it counts" : "are not insurers: they count"} in the P/E only.` : ""}`}
        actions={
          <form onSubmit={add} className="flex flex-wrap items-center gap-2">
            <label htmlFor="insurer-add-peer" className="text-ink-2">
              Add a peer
            </label>
            <select
              id="insurer-add-peer"
              value={choice}
              onChange={(event) => {
                setChoice(event.target.value);
                setProblem(null);
              }}
              aria-invalid={problem !== null}
              aria-describedby={problem ? "insurer-add-peer-problem" : undefined}
              className="h-7 max-w-[16rem] rounded-control border border-field-border bg-paper px-2 text-ink aria-invalid:border-error aria-invalid:bg-error-tint"
            >
              <option value="">Choose an insurer</option>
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
          <div id="insurer-add-peer-problem" className="mb-3 max-w-[78ch]">
            <Notice tone="error">{problem}</Notice>
          </div>
        )}
        <Sheet startAtEnd id={PEERS_TABLE} caption="Peers and their multiples" unit="$ per share; multiples" columns={PEER_COLUMNS} rows={rows} />
      </Exhibit>
    </>
  );
}

const withRoe = (roe: string): string => `an ${roe}`;
