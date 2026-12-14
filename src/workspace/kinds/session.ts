import type { KindPeerFigures } from "./types";
import type { PeerEdits } from "./peers";
import { isRecord as record, onCurrentDefaults, openCases, type PreviousCase } from "../session";
import type { SectorKind } from "@/data/sector";
import { atKindDefaults, type KindStore } from "./store";

const VERSION = 1;
const identifiers = new Set(["id", "role", "method", "family", "subtype", "capitalBasis"]);
// Reject partial settings and obsolete part or stress grids before evaluation.
function fits(value: unknown, template: unknown): boolean {
  if (Array.isArray(template)) return Array.isArray(value) && value.length === template.length && template.every((v, i) => fits(value[i], v));
  if (record(template)) return record(value) && Object.entries(template).every(([k, v]) => identifiers.has(k) ? value[k] === v : fits(value[k], v));
  if (template === null) return value === null || Number.isFinite(value);
  return typeof template === "number" ? Number.isFinite(value) : typeof template === typeof value;
}

// Save only the ticker choice. Rehydrate current figures and exclude
// newly added defaults so yesterday's saved quote cannot win.
export function savedSettings(settings: unknown) {
  const edits = (settings as { peerEdits?: PeerEdits }).peerEdits;
  return edits ? { ...settings as object, peerEdits: { removed: edits.removed, added: edits.added.map((p) => p.ticker) } } : settings;
}

function currentPeers(value: unknown, candidates: KindPeerFigures[], starting: Record<string, KindPeerFigures>) {
  if (!record(value) || !Array.isArray(value.removed) || !Array.isArray(value.added)
    || ![...value.removed, ...value.added].every((v) => typeof v === "string")) return null;
  // A delisted or reclassified peer cannot silently disappear from the case.
  const removed = [...new Set<string>(value.removed)];
  if (removed.some(ticker => !Object.hasOwn(starting, ticker))) return null;
  const symbols = new Set<string>(value.added);
  const added = candidates.filter((peer) => symbols.has(peer.ticker) && !Object.hasOwn(starting, peer.ticker));
  if ([...symbols].some(ticker => !Object.hasOwn(starting, ticker) && !added.some(peer => peer.ticker === ticker))) return null;
  return { added, removed };
}

export function attachKindSession(store: KindStore<unknown>, kind: SectorKind, ticker: string, basis: string,
  candidates: KindPeerFigures[], starting: Record<string, KindPeerFigures>, identity?: string,
  onPrevious?: (cases: PreviousCase[]) => void) {
  const key = `deepvalue:kind:${kind}:${ticker.toUpperCase()}`;
  const defaults = store.getState().defaults;
  const cases = openCases(key, saved => {
    if (saved.version !== VERSION || saved.basis !== basis || (identity && saved.identity && saved.identity !== identity)
      || !record(saved.settings) || !fits(saved.settings, defaults)) return null;
    const settings = { ...saved.settings };
    if (settings.peerEdits !== undefined) {
      const edits = currentPeers(settings.peerEdits, candidates, starting);
      if (!edits) return null;
      settings.peerEdits = edits;
    }
    if (!record(saved.defaults) || !record(defaults)) return settings;
    const restored = { ...onCurrentDefaults(settings, saved.defaults, defaults) };
    // Parts are fixed by the model and validated by ID above. Editing one
    // multiple must not freeze every other part's quote-derived defaults.
    const previous = saved.defaults.parts;
    const fresh = defaults.parts;
    if (Array.isArray(settings.parts) && Array.isArray(previous) && Array.isArray(fresh)) {
      if (!fits(previous, fresh)) return null;
      restored.parts = settings.parts.map((part, i) => onCurrentDefaults(part, previous[i], fresh[i]));
    }
    return restored;
  });
  onPrevious?.(cases.previous.flatMap(({ settings, savedAt }) =>
    record(settings) ? [{ inputs: settings, savedAt: typeof savedAt === "string" ? savedAt : undefined }] : []));
  if (cases.current) {
    store.getState().restore(cases.current);
    store.setState({ session: "restored" });
  } else if (cases.blocked) {
    store.setState({ session: "failed" });
  }
  return store.subscribe((state, before) => {
    if (state.settings === before.settings) return;
    const ok = cases.save(atKindDefaults(state) ? null : {
      version: VERSION, basis, identity, savedAt: new Date().toISOString(), defaults: state.defaults, settings: savedSettings(state.settings),
    });
    const session = ok ? null : "failed";
    if (state.session !== session) store.setState({ session });
  });
}
