"use client";

// The open REIT's workspace, with the reader's peer set applied: the results (and the results before the last edit) are
// the spec's on the settings in use, recomputed on the peers in use where the reader has added or taken one out.

import { useMemo } from "react";
import { useKindState, useKindWorkspace } from "@/components/workspace/KindProvider";
import type { ReitResults, ReitSettings } from "@/workspace/kinds/reit";
import type { KindContext } from "@/workspace/kinds/types";
import { changesPeers, contextWithPeers, type ReitViewSettings } from "./peers";
import type { EditableField } from "./navTables";

export function useReit() {
  const workspace = useKindWorkspace<ReitViewSettings, ReitResults>();
  const { spec, company, quote, context, settings, store } = workspace;
  const previousSettings = useKindState<ReitViewSettings, ReitViewSettings | null>((state) => state.previous);
  const defaults = useKindState<ReitViewSettings, ReitViewSettings>((state) => state.defaults);

  const peerContext: KindContext = useMemo(() => contextWithPeers(context, settings.peerEdits), [context, settings.peerEdits]);
  const results: ReitResults = useMemo(
    () => (changesPeers(settings) ? (spec.evaluate(company, quote, settings, peerContext) as ReitResults) : workspace.results),
    [spec, company, quote, settings, peerContext, workspace.results],
  );
  const previousResults: ReitResults | null = useMemo(() => {
    if (!previousSettings) return null;
    if (!changesPeers(previousSettings) && !changesPeers(settings)) return workspace.previousResults;
    return spec.evaluate(company, quote, previousSettings, contextWithPeers(context, previousSettings.peerEdits)) as ReitResults;
  }, [spec, company, quote, context, settings, previousSettings, workspace.previousResults]);

  const edit = store.getState().edit;
  const set = useMemo(() => (field: EditableField, value: number) => edit((current) => ({ ...current, [field]: value }) as ReitViewSettings), [edit]);

  return {
    ...workspace,
    results,
    previousResults,
    /** The context with the peer set in use. */
    peerContext,
    defaultSettings: defaults as ReitSettings,
    fieldNotes: workspace.defaults.fieldNotes ?? {},
    set,
    edit,
  };
}
