"use client";

import { fetchPeer } from "@/data/marketStatus";

import { X } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import type { KindPeerFigures } from "@/workspace/kinds/types";
import { priceAttribution } from "@/workspace/format";
import { COMPS_TERMS, compsTitle, DRIVER_COLUMNS, driverRows, IMPLIED_COLUMNS, impliedRows, peerColumns, peerRows } from "./compsTables";
import { addPeer, peerProblem, removePeer, type ReitViewSettings } from "./peers";
import { useReit } from "./useReit";

const list = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Trading comparables for a REIT: P/FFO, P/AFFO, the implied cap rate, the dividend yield, P/NAV and EV/EBITDA. */
export function ReitComps() {
  const { company, quote, results, previousResults, peerContext, peerCandidates, edit, sources } = useReit();
  const ticker = company.identity.ticker;
  const name = company.identity.name;
  const subject = useMemo(() => ({ ticker, name }), [ticker, name]);
  const peers = useMemo(() => Object.values(peerContext.reference.peerFigures).filter((peer) => peer.ticker !== ticker), [peerContext, ticker]);
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const listId = useId();

  const tables = useMemo(
    () => ({ implied: impliedRows(results), peers: peerRows(results, peers, subject, quote), drivers: driverRows(results, peers, subject) }),
    [results, peers, quote, subject],
  );
  const before = useMemo(() => (previousResults ? { implied: impliedRows(previousResults) } : null), [previousResults]);

  const remove = (ticker: string) => edit((current) => removePeer(current as ReitViewSettings, ticker));
  const peerTableRows: SheetRow[] = tables.peers.map((row) =>
    peers.some((peer) => peer.ticker === row.key)
      ? {
          ...row,
          labelExtra: (
            <button
              type="button"
              onClick={() => remove(row.key)}
              aria-label={`Remove ${row.label} from the peers`}
              title="Remove from the peers"
              className="grid size-5 shrink-0 place-items-center rounded-control text-ink-3 hover:bg-panel-strong hover:text-ink"
            >
              <X aria-hidden size={12} strokeWidth={2} />
            </button>
          ),
        }
      : row,
  );

  const add = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    const symbol = typed.trim().toUpperCase();
    const why = peerProblem(symbol, subject.ticker, peers.map((peer) => peer.ticker), peerCandidates);
    if (why) return setProblem(why);
    setLoading(symbol);
    setProblem(null);
    try {
      const response = await fetchPeer(`/api/kind-peer/${encodeURIComponent(symbol)}?kind=reit`, sources.marketID);
      const body = (await response.json()) as { peer?: KindPeerFigures; error?: string };
      if (!response.ok || !body.peer) {
        setProblem(body.error ?? `${symbol}'s figures could not be loaded.`);
      } else {
        const peer = body.peer;
        edit((current) => addPeer(current as ReitViewSettings, peer));
        setTyped("");
      }
    } catch {
      setProblem(`${symbol}'s figures could not be loaded. Try again.`);
    } finally {
      setLoading(null);
    }
  };

  const unpriced = peers.filter((peer) => peer.price === null).map((peer) => peer.ticker);
  const source = `Source: each REIT's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}, at its saved share price; every multiple on the same definitions as ${name}'s.${quote ? ` ${priceAttribution(quote)}` : ""}`;

  return (
    <>
      <Exhibit
        lead
        title={compsTitle(results, name, peers.length)}
        description={`Each multiple the peers trade at, applied to this REIT's own figures, at the peers' lower quartile, median and upper quartile. A multiple needs three peers with a figure. ${results.evToEbitdaPeers.note} ${COMPS_TERMS}`}
        source={`Source: the peer table below, applied to ${name}'s ${results.period?.isLtm ? "last twelve months" : "latest fiscal year"}. Value is per share and operating partnership unit.`}
      >
        <Sheet startAtEnd compact id="comps-implied" caption="Value implied by the peers' multiples" columns={IMPLIED_COLUMNS} rows={tables.implied} previousRows={before?.implied} />
      </Exhibit>

      <Exhibit
        title={peers.length === 0 ? "The peer set is empty" : `${peers.length} ${peers.length === 1 ? "peer" : "peers"}, REITs with saved figures${unpriced.length > 0 ? `; ${list(unpriced)} ${unpriced.length === 1 ? "has" : "have"} no saved price` : ""}`}
        description="Peers are yours to choose from the REITs with saved figures. Take one out with the cross beside its name."
        actions={
          <form onSubmit={add} className="flex items-center gap-2">
            <label htmlFor="add-reit-peer" className="text-ink-2">
              Add a peer
            </label>
            <input
              id="add-reit-peer"
              list={listId}
              value={typed}
              onChange={(event) => {
                setTyped(event.target.value);
                setProblem(null);
              }}
              placeholder="Ticker"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={problem !== null}
              aria-describedby={problem ? "add-reit-peer-problem" : undefined}
              className="h-7 w-28 rounded-control border border-field-border bg-paper px-2 uppercase"
            />
            <datalist id={listId}>
              {peerCandidates
                .filter((candidate) => !peers.some((peer) => peer.ticker === candidate.ticker))
                .map((candidate) => (
                  <option key={candidate.ticker} value={candidate.ticker}>
                    {candidate.name}
                    {candidate.group ? `, ${candidate.group}` : ""}
                  </option>
                ))}
            </datalist>
            <TextButton submit disabled={loading !== null}>
              {loading ? "Adding" : "Add"}
            </TextButton>
          </form>
        }
        source={source}
      >
        {(problem || loading) && (
          <div className="mb-3 space-y-2">
            {problem && (
              <div id="add-reit-peer-problem">
                <Notice tone="error">{problem}</Notice>
              </div>
            )}
            {loading && <Notice>Loading {loading}.</Notice>}
          </div>
        )}
        <Sheet startAtEnd compact id="comps-peers" caption="Peers and their multiples" unit="Price in $" columns={peerColumns(results)} rows={peerTableRows} />
      </Exhibit>

      <Exhibit
        title="What the multiples sit on: each REIT's growth, leverage and payout"
        description="A peer that grows faster or borrows less earns a higher multiple; read the ranges above against these."
        source={source}
      >
        <Sheet startAtEnd compact id="comps-drivers" caption="Peers' growth, leverage and payout" columns={DRIVER_COLUMNS} rows={tables.drivers} />
      </Exhibit>
    </>
  );
}
