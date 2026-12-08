"use client";

import { X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import { Checkbox } from "@/components/ui/Checkbox";
import { Exhibit } from "@/components/ui/Exhibit";
import { Notice, TextButton } from "@/components/ui/Notice";
import { Sheet, type SheetRow } from "@/components/ui/Sheet";
import { useWorkspace, useWorkspaceState } from "@/components/workspace/WorkspaceProvider";
import { DEMO_TICKERS } from "@/data/demo/companies";
import { MINIMUM_PEERS } from "@/engines/comps/engine";
import { dollarsBeside, multiple, perShare } from "@/workspace/format";
import { outsidePeers, startingPeers } from "@/workspace/peers";
import { addPeer, removePeer } from "@/workspace/store";
import { compsImpliedTable, peerFiguresTable, peerTable } from "@/workspace/tables/relative";

const list = (items: string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/** Trading comparables: the peers, their multiples, and what those multiples make the company worth. */
export function CompsTab() {
  const { subject, comps, previousComps, peerErrors, retryPeer, quote, hasMarketQuote, store, sources, company } = useWorkspace();
  const filings = company.report
    ? `${company.identity.name}'s uploaded report, read by Claude; each peer's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}`
    : `each company's filings on SEC EDGAR${sources.demoFinancials ? ", saved" : ""}`;
  const inputs = useWorkspaceState((state) => state.inputs);
  const previous = useWorkspaceState((state) => state.previous);
  const edit = store.getState().edit;
  const price = quote?.price ?? null;
  const name = subject.name;

  const [ticker, setTicker] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const tables = useMemo(
    () => ({
      implied: compsImpliedTable(comps.result, subject),
      peers: peerTable(comps, inputs, subject, price, edit),
      figures: peerFiguresTable(comps, subject),
    }),
    [comps, inputs, subject, price, edit],
  );
  const before = useMemo(
    () =>
      previousComps && previous
        ? { implied: compsImpliedTable(previousComps.result, subject), peers: peerTable(previousComps, previous, subject, price, edit) }
        : null,
    [previousComps, previous, subject, price, edit],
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
  const title =
    chosen === 0
      ? `No peers are chosen for ${name} yet`
      : headline && headline.low.perShare !== null && headline.high.perShare !== null && typeof median === "number"
        ? `Peers trade at a median ${multiple(median)} ${headline.kind === "priceEarnings" ? "earnings" : headline.kind === "evRevenue" ? "revenue" : headline.kind === "evEbit" ? "operating income" : "EBITDA"}, which puts ${name} at ${perShare(headline.low.perShare)} to ${perShare(headline.high.perShare)} a share`
        : comps.priced < MINIMUM_PEERS
          ? `${comps.priced} of ${chosen} peers have a share price; ${MINIMUM_PEERS} are needed to value ${name} on their multiples`
          : `The peers' multiples cannot be applied to ${name}'s figures`;

  const add = (event: FormEvent): void => {
    event.preventDefault();
    const symbol = ticker.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol)) return setProblem("Enter a ticker symbol, such as KO.");
    if (symbol === subject.ticker) return setProblem(`${symbol} is the company being valued, so it cannot be its own peer.`);
    if (inputs.peers.includes(symbol)) return setProblem(`${symbol} is already a peer.`);
    edit((current) => addPeer(current, symbol));
    setTicker("");
    setProblem(null);
  };

  // Every company the app has saved figures for: the 25 and the peers saved beside them.
  const suggestions = [...DEMO_TICKERS, ...outsidePeers(DEMO_TICKERS)].filter((entry) => entry !== subject.ticker && !inputs.peers.includes(entry));
  const priceNote = hasMarketQuote || comps.peers.some((peer) => peer.price !== null) ? "" : " No market data source is connected, so each peer's share price is yours to enter.";

  return (
    <>
      <Exhibit
        lead
        title={title}
        description={
          tables.implied.rows.length > 0
            ? "Each multiple the peers trade at, applied to this company's own figures, at the lower quartile, median and upper quartile of the peers."
            : undefined
        }
        source={`Source: the peer table below, applied to ${name}'s last twelve months. Value per share is equity value over diluted shares.`}
      >
        {tables.implied.rows.length > 0 ? (
          <Sheet id="comps-implied" caption="Value implied by the peers' multiples" columns={tables.implied.columns} rows={tables.implied.rows} previousRows={before?.implied.rows} />
        ) : (
          <p className="max-w-[60ch] text-ink-2">
            {chosen === 0
              ? "Add at least three companies in the same business below. Their trading multiples, applied to this company's figures, give a range of value."
              : `Multiples need a share price for each peer.${priceNote} Enter prices in the blue cells below; the range appears once ${MINIMUM_PEERS} peers have one.`}
          </p>
        )}
        {tables.implied.rows.length > 0 && comps.result.notes.length > 0 && (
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
          <form onSubmit={add} className="flex items-center gap-2">
            <label htmlFor="add-peer" className="text-ink-2">
              Add a peer
            </label>
            <input
              id="add-peer"
              list="add-peer-suggestions"
              value={ticker}
              onChange={(event) => {
                setTicker(event.target.value.toUpperCase());
                setProblem(null);
              }}
              placeholder="Ticker"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={problem !== null}
              aria-describedby={problem ? "add-peer-problem" : undefined}
              className="h-7 w-24 rounded-control border border-field-border bg-paper px-2 font-semibold text-ink uppercase placeholder:font-normal placeholder:text-ink-3 placeholder:normal-case aria-invalid:border-error aria-invalid:bg-error-tint"
            />
            <datalist id="add-peer-suggestions">
              {suggestions.map((entry) => (
                <option key={entry} value={entry} />
              ))}
            </datalist>
            <TextButton submit>Add</TextButton>
          </form>
        }
        source={`Source: ${filings}; share prices from ${comps.peers.some((peer) => peer.price !== null) ? "the market data source named on each" : "your entries"}. Amounts: ${peerUnit}. Enterprise value is equity market value plus net debt, noncontrolling interests and preferred stock.`}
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
          source={`Source: ${filings}. Figures in green are read from a filing or report; figures in italic are derived from them. Select a figure to see its filing.`}
        >
          <Sheet id="comps-figures" caption="Peer figures" unit={peerUnit} columns={tables.figures.columns} rows={tables.figures.rows} />
        </Exhibit>
      )}
    </>
  );
}
