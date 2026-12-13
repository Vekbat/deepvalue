import type { KindPeerFigures } from "./types";
import type { PeerEdits } from "./peers";
import { onCurrentDefaults } from "../session";
import type { SectorKind } from "@/data/sector";
import { atKindDefaults, type KindStore } from "./store";

const VERSION = 1;
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// Reject partial settings and obsolete part or stress grids before evaluation.
function fits(value: unknown, template: unknown): boolean {
  if (Array.isArray(template)) return Array.isArray(value) && value.length === template.length && template.every((v, i) => fits(value[i], v));
  if (record(template)) return record(value) && Object.entries(template).every(([k, v]) => fits(value[k], v));
  if (template === null) return value === null || Number.isFinite(value);
  return typeof template === "number" ? Number.isFinite(value) : typeof template === typeof value;
}

// Save only the ticker choice. Rehydrate current figures and exclude
// newly added defaults so yesterday's saved quote cannot win.
function savedSettings(settings: unknown) {
  const edits = (settings as { peerEdits?: PeerEdits }).peerEdits;
  return edits ? { ...settings as object, peerEdits: { removed: edits.removed, added: edits.added.map((p) => p.ticker) } } : settings;
}

function currentPeers(value: unknown, candidates: KindPeerFigures[], starting: Record<string, KindPeerFigures>) {
  if (!record(value) || !Array.isArray(value.removed) || !Array.isArray(value.added)
    || ![...value.removed, ...value.added].every((v) => typeof v === "string")) return null;
  const removed = [...new Set<string>(value.removed)].filter((ticker) => Object.hasOwn(starting, ticker));
  const symbols = new Set<string>(value.added);
  const added = candidates.filter((peer) => symbols.has(peer.ticker) && !Object.hasOwn(starting, peer.ticker));
  return { added, removed };
}

export function attachKindSession(store: KindStore<unknown>, kind: SectorKind, ticker: string, basis: string,
  candidates: KindPeerFigures[], starting: Record<string, KindPeerFigures>) {
  const key = `deepvalue:kind:${kind}:${ticker.toUpperCase()}`;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw);
      const defaults = store.getState().defaults;
      if (saved?.version === VERSION && saved.basis === basis && record(saved.settings) && fits(saved.settings, defaults)) {
        if (saved.settings.peerEdits !== undefined) {
          const edits = currentPeers(saved.settings.peerEdits, candidates, starting);
          if (!edits) throw new SyntaxError("Invalid peer choices");
          saved.settings.peerEdits = edits;
        }
        store.getState().restore(onCurrentDefaults(saved.settings, saved.defaults, defaults));
        store.setState({ session: "restored" });
      }
    }
  } catch (error) {
    // A corrupt record can be replaced on the next edit.
    if (!(error instanceof SyntaxError)) store.setState({ session: "failed" });
  }
  return store.subscribe((state, before) => {
    if (state.settings === before.settings) return;
    try {
      if (atKindDefaults(state)) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify({ version: VERSION, basis, defaults: state.defaults, settings: savedSettings(state.settings) }));
      if (state.session) store.setState({ session: null });
    } catch {
      store.setState({ session: "failed" });
    }
  });
}
