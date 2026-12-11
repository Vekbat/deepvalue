"use client";

// The open REIT's workspace. The provider values it on the peer set in use (settings.peerEdits), so the results here,
// the headline and the company bar all follow the reader's peer edits.

import { useMemo, useSyncExternalStore } from "react";
import { useKindState, useKindWorkspace } from "@/components/workspace/KindProvider";
import type { ReitResults, ReitSettings } from "@/workspace/kinds/reit";
import type { ReitViewSettings } from "./peers";
import type { EditableField } from "./navTables";

export function useReit() {
  const workspace = useKindWorkspace<ReitViewSettings, ReitResults>();
  const { context, store } = workspace;
  const defaults = useKindState<ReitViewSettings, ReitViewSettings>((state) => state.defaults);

  const edit = store.getState().edit;
  const set = useMemo(() => (field: EditableField, value: number) => edit((current) => ({ ...current, [field]: value }) as ReitViewSettings), [edit]);

  return {
    ...workspace,
    /** The context with the peer set in use (the provider applies the reader's peer edits). */
    peerContext: context,
    defaultSettings: defaults as ReitSettings,
    fieldNotes: workspace.defaults.fieldNotes ?? {},
    set,
    edit,
  };
}

const PHONE = "(max-width: 47.5rem)";
const onPhoneChange = (change: () => void): (() => void) => {
  const query = window.matchMedia(PHONE);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
};

/** Whether the page is at the phone layout (below 47.5rem), for a table that shows fewer columns there. False on the server. */
export const usePhone = (): boolean => useSyncExternalStore(onPhoneChange, () => window.matchMedia(PHONE).matches, () => false);
