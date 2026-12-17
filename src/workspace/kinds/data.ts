// What the server hands a kind's workspace: the company, its price, the context its spec reads and the starting
// assumptions. Shared by the server loader (kinds/load.ts) and the browser (components/workspace/KindWorkspace.tsx).

import type { DataSourceInfo, ReferenceNote } from "@/components/workspace/WorkspaceProvider";
import type { CompanyFinancials } from "@/data/model";
import type { MarketQuote } from "@/data/providers/types";
import type { SectorKind } from "@/data/sector";
import type { KindContext, KindDefaults, KindPeerFigures } from "./types";

export interface KindWorkspaceData {
  /** An unresolved SEC filing: the valuation last published and the filings awaiting review. No current value is shown. */
  filingHold?: import("@/data/universe/filingHolds").FilingHold;
  /** Earnings releases routed to the filed statements and not yet reflected in them: a cited note, not a hold. */
  filedReleases?: import("@/data/universe/filingHolds").FiledRelease[];
  reviewedAsOf?: string;
  savedMemo?: import("@/workspace/brief").SavedMemo;
  /** The reviewed memo, dated, once the evidence has moved on (src/workspace/datedMemo.ts). */
  datedMemo?: import("@/workspace/datedMemo").DatedMemo;
  /** A dated memo a rule has withdrawn: its close and why. */
  memoRefresh?: import("@/workspace/datedMemo").MemoRefresh;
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
