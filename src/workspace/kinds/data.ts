// What the server hands a kind's workspace: the company, its price, the context its spec reads and the starting
// assumptions. Shared by the server loader (kinds/load.ts) and the browser (components/workspace/KindWorkspace.tsx).

import type { DataSourceInfo, ReferenceNote } from "@/components/workspace/WorkspaceProvider";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorKind } from "@/data/sector";
import type { KindContext, KindDefaults, KindPeerFigures } from "./types";

export interface KindWorkspaceData {
  reviewedAsOf?: string;
  savedMemo?: import("@/workspace/brief").SavedMemo;
  kind: SectorKind;
  company: CompanyFinancials;
  quote: MarketQuote | null;
  context: KindContext;
  defaults: KindDefaults<unknown>;
  referenceNotes: ReferenceNote[];
  sources: DataSourceInfo;
  /** The index's verdict on the company: covered, with notes, or under review, and why. Null outside the index. */
  coverage: { state: string; note: string | null; review: string | null } | null;
  /** Companies of the same kind with saved figures, to offer as peers in the comparables tab (fetch /api/kind-peer/T?kind=K). */
  peerCandidates: (KindPeerFigures & { group: string | null })[];
}
