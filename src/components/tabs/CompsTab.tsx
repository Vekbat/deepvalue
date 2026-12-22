"use client";

import { X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { MINIMUM_PEERS } from "@/engines/comps/engine";
import { dollarsBeside, multiple, perShare } from "@/workspace/format";
import { captiveMarketClaims } from "@/workspace/model";
import { marketValue, startingPeers } from "@/workspace/peers";
import { addPeer, removePeer } from "@/workspace/store";
import { compsImpliedTable, peerFiguresTable, peerTable } from "@/workspace/tables/relative";
import { DIAGNOSTIC_COMPS } from "@/workspace/valuationNotice";
import { PeerField } from "./PeerField";
import { useValuationLead } from "./useFootballField";

const list = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Trading comparables: the peers, their multiples, and what those multiples make the company worth. */
export function CompsTab() {
  const { financials, subject, comps, previousComps, peerErrors, retryPeer, quote, hasMarketQuote, store, sources, company } = useWorkspace();
  const filings = company.report
    ? `${company.identity.name}'s uploaded report, read by AI; each peer's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}`
    : `each company's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}`;
  const inputs = useWorkspaceState((state) => state.inputs);
  const previous = useWorkspaceState((state) => state.previous);
  const edit = store.getState().edit;
  const price = quote?.price ?? null;
  const name = subject.name;
  // Withheld exactly as on the Overview and the DCF: the peers and their multiples stay, what they imply does not.
  const { withheld } = useValuationLead(inputs.activeCase);

  const [ticker, setTicker] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const tables = useMemo(
    () => {
      // Override the subject's displayed sources only. Saved peers and memo evidence share peerSources.
      const claims = captiveMarketClaims(financials, inputs, subject, marketValue(subject, price));
      return {
        implied: compsImpliedTable(comps.result, comps.subject, claims),
        peers: peerTable(comps, inputs, comps.subject, price, edit, claims),
        figures: peerFiguresTable(comps, comps.subject, claims),
      };
    },
    [comps, inputs, price, edit, financials, subject],
  );
  const before = useMemo(
    () =>
      previousComps && previous
        ? { implied: compsImpliedTable(previousComps.result, previousComps.subject), peers: peerTable(previousComps, previous, previousComps.subject, price, edit) }
        : null,
    [previousComps, previous, price, edit],
  );

  // Each peer row can be taken out of the set from its own label.
  const peerRows: SheetRow[] = tables.peers.rows.map((row) =>
    inputs.peers.includes(row.key)
      ? {
          ...row,
          labelExtra: (
            <button
              type="button"
              onClick={() => edit((current) => removePeer(current, row.key))}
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

  const loading = comps.waiting.filter((peer) => !(peer in peerErrors));
  const failed = comps.waiting.filter((peer) => peer in peerErrors);
  // The count in a title is of the peers in the table beneath it, not of every ticker asked for.
  const chosen = comps.peers.length + loading.length;
  const unpriced = comps.peers.length - comps.priced;
  // Named only while the set is still the one the company started with.
  const start = startingPeers(subject.ticker, company.identity.sic);
  // Peers are US filers, so their figures are in dollars; this company's own row is in its own currency.
  const peerUnit = dollarsBeside(name);
  const group = start.group && start.tickers.length === inputs.peers.length && start.tickers.every((entry) => inputs.peers.includes(entry)) ? start.group : null;

  const headline = comps.result.implied.find((range) => range.kind === "evEbitda") ?? comps.result.implied[0];
  const median = headline ? comps.result.statistics[headline.kind]?.median : null;
  const title = withheld ? DIAGNOSTIC_COMPS :
    chosen === 0
      ? `No peers are chosen for ${name} yet`
      : headline && headline.low.perShare !== null && headline.high.perShare !== null && typeof median === "number"
        ? `Peers trade at a median ${multiple(median)} ${headline.kind === "priceEarnings" ? "earnings" : headline.kind === "evRevenue" ? "revenue" : headline.kind === "evEbit" ? "operating income" : "EBITDA"}, which puts ${name} at ${perShare(headline.low.perShare)} to ${perShare(headline.high.perShare)} a share`
        : comps.priced < MINIMUM_PEERS
          ? `${comps.priced} of ${chosen} peers have a share price; ${MINIMUM_PEERS} are needed to value ${name} on their multiples`
          : `The peers' multiples cannot be applied to ${name}'s figures`;

  const addSymbol = (typed: string): void => {
    const symbol = typed.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return setProblem("Enter a ticker symbol, such as KO.");
    if (symbol === subject.ticker) return setProblem(`${symbol} is the company being valued, so it cannot be its own peer.`);
    if (inputs.peers.includes(symbol)) return setProblem(`${symbol} is already a peer.`);
    edit((current) => addPeer(current, symbol));
    setTicker("");
    setProblem(null);
  };
  const add = (event: FormEvent): void => {
    event.preventDefault();
    addSymbol(ticker);
  };

  const priceNote = hasMarketQuote || comps.peers.some((peer) => peer.price !== null) ? "" : " No market data source is connected, so each peer's share price is yours to enter.";

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={
          !withheld && tables.implied.rows.length > 0
            ? "Each multiple the peers trade at, applied to this company's own figures, at the lower quartile, median and upper quartile of the peers."
            : undefined
        }
        source={withheld ? "Source: the peer table below." : `Source: the peer table below, applied to ${name}'s last twelve months. Value per share is equity value over diluted shares.`}
      >
        {withheld ? (
          <div className="max-w-[78ch]">
            <Notice tone="warning">{withheld} The peers&apos; multiples below are for reference and are not applied to this company&apos;s figures.</Notice>
          </div>
        ) : tables.implied.rows.length > 0 ? (
          <Sheet id="comps-implied" caption="Value implied by the peers' multiples" columns={tables.implied.columns} rows={tables.implied.rows} previousRows={before?.implied.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">
            {chosen === 0
              ? "Add at least three companies in the same business below. Their trading multiples, applied to this company's figures, give a range of value."
              : `Multiples need a share price for each peer.${priceNote} Enter prices in the blue cells below; the range appears once ${MINIMUM_PEERS} peers have one.`}
          </p>
        )}
        {!withheld && tables.implied.rows.length > 0 && comps.result.notes.length > 0 && (
          <ul className="mt-3 max-w-[78ch] space-y-1 text-ink-2">
            {comps.result.notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
      </Exhibit>

      <Exhibit
        title={
          chosen === 0
            ? "The peer set is empty"
            : `${chosen} ${chosen === 1 ? "peer" : "peers"}${group ? `: ${group.toLowerCase()}, the starting set` : ""}${unpriced > 0 ? `; ${unpriced} still ${unpriced === 1 ? "needs" : "need"} a share price` : ""}`
        }
        description="Peers are yours to choose. A blue price is one to type; press Enter on it, or type over it."
        actions={
          <form onSubmit={add} className="relative flex items-center gap-2">
            <label htmlFor="add-peer" className="text-ink-2">
              Add a peer
            </label>
            {/* Suggests from every company with saved figures, a dozen at a time. */}
            <PeerField
              value={ticker}
              onChange={(next) => {
                setTicker(next);
                setProblem(null);
              }}
              onPick={addSymbol}
              subject={subject.ticker}
              exclude={inputs.peers}
              invalid={problem !== null}
              describedBy={problem ? "add-peer-problem" : undefined}
            />
            <TextButton submit>Add</TextButton>
          </form>
        }
        source={`Source: ${filings}; share prices from ${comps.peers.some((peer) => peer.price !== null) ? "the market data source named on each" : "your entries"}. Amounts: ${peerUnit}. Enterprise value is equity market value plus ${inputs.dcf.financeArm ? "net debt and other claims" : "net debt, noncontrolling interests and preferred stock"}.`}
      >
        {(problem || loading.length > 0 || failed.length > 0) && (
          <div className="mb-3 space-y-2">
            {problem && (
              <div id="add-peer-problem">
                <Notice tone="error">{problem}</Notice>
              </div>
            )}
            {loading.length > 0 && <Notice>Loading {list(loading)}.</Notice>}
            {failed.map((peer) => (
              <Notice
                key={peer}
                tone="warning"
                action={
                  <span className="flex gap-2">
                    {peerErrors[peer]?.retryable && <TextButton onClick={() => retryPeer(peer)}>Try again</TextButton>}
                    <TextButton onClick={() => edit((current) => removePeer(current, peer))}>Remove</TextButton>
                  </span>
                }
              >
                {peer} is not in the table. {peerErrors[peer]?.message}
              </Notice>
            ))}
          </div>
        )}
        {comps.peers.map(peer => peer.carried && (
          <p key={peer.ticker} className="mb-2 text-note text-warning">{peer.ticker} · {peer.carried}</p>
        ))}
        <Sheet startAtEnd id="comps-peers" caption="Peers, their value and their multiples" unit={peerUnit} columns={tables.peers.columns} rows={peerRows} previousRows={before?.peers.rows} />
        <div className="mt-3">
          <Checkbox
            checked={inputs.ebitdaBeforeStockComp ?? false}
            onChange={(checked) => edit((current) => ({ ...current, ebitdaBeforeStockComp: checked }))}
          >
            EBITDA before stock-based compensation, for {name} and every peer
          </Checkbox>
          <p className="mt-1 max-w-[72ch] text-note text-ink-2">
            The basis software and other companies that pay heavily in shares are quoted on. Off, EBITDA is after it for all of them, which treats share awards as the cost they are. The DCF and the buyout are unaffected; precedent deals stay on their filed basis.
          </p>
        </div>
      </Exhibit>

      {comps.peers.length > 0 && (
        <Exhibit
          title="What the multiples are built from: each company's last twelve months"
          notes={tables.figures.notes}
          source={`Source: ${filings}. Figures in green are read from a filing or report; figures in italic are derived from them. Select a figure to see its filing.`}
        >
          <Sheet id="comps-figures" caption="Peer figures" unit={peerUnit} columns={tables.figures.columns} rows={tables.figures.rows} />
        </Exhibit>
      )}
    </>
  );
}
