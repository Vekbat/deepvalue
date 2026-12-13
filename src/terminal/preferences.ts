import { z } from "zod";
import { COMPARE_LIMIT } from "@/components/landing/screen";
import { initial, lists, normalizeFilter, positions } from "./filters";
import { METRICS, type ScreenRow } from "./catalog";
const metric = z.enum(METRICS);
const sortKey = z.union([metric, z.literal("ticker")]);
const threshold = z.object({
  ticker: z.string(),
  field: metric,
  limit: z.number(),
  direction: z.enum(["above", "below"]),
  anchor: z.number(),
  date: z.string().nullable().optional(),
});
const filter = z.object({
  scope: z.string(),
  position: z.enum(positions).optional(),
  country: z.string().optional(),
  sector: z.string().optional(),
  rules: z
    .array(z.object({ field: metric, op: z.enum(["<", ">", "<=", ">="]), limit: z.number().nullable() }))
    .max(24)
    .optional(),
  text: z.string(),
  maxEV: z.string().refine((v) => v === "" || Number.isFinite(Number(v))),
  minGrowth: z.string().refine((v) => v === "" || Number.isFinite(Number(v))),
  hideReview: z.boolean(),
});
const savedCase = z.object({
  name: z.string().trim().min(1).max(48),
  snapshot: z.string(),
  ticker: z.string(),
  date: z.string(),
  bear: z.number().nullable(),
  base: z.number(),
  bull: z.number().nullable(),
  stress: z
    .object({
      capex: z.number(),
      workingCapital: z.number(),
      wacc: z.number(),
      growth: z.number(),
      exit: z.number(),
      debt: z.number(),
      shares: z.number(),
    })
    .nullable(),
});
export type SavedCase = z.infer<typeof savedCase>;
export const prefs = z.object({
  filter,
  compact: z.boolean().default(false),
  cases: z.array(savedCase).default([]),
  selected: z.string(),
  width: z.number().min(300).max(540).default(390),
  alerts: z.array(threshold).default([]),
  recent: z.array(z.string()).default([]),
  lists: z.array(z.object({ name: z.string(), tickers: z.array(z.string()) })).default([]),
  stars: z.array(z.string()),
  columns: z.array(metric).min(1),
  sort: z.union([metric, z.literal("ticker")]),
  desc: z.boolean(),
  screens: z.array(
    z.object({
      name: z.string(),
      filter,
      selected: z.string().optional(),
      sort: sortKey.optional(),
      desc: z.boolean().optional(),
      width: z.number().min(300).max(540).optional(),
      members: z.array(z.string()).optional(),
      columns: z.array(metric).min(1),
    }),
  ),
  notes: z.array(z.object({ ticker: z.string(), body: z.string(), version: z.string() })),
  checkpoint: z
    .object({
      key: z.string(),
      date: z.string().nullable(),
      rows: z.array(
        z.object({
          ticker: z.string(),
          accession: z.string().nullable().optional(),
          latestFiled: z.string().nullable().optional(),
          price: z.number().nullable(),
          value: z.number().nullable(),
          method: z.string().nullable(),
          state: z.string(),
        }),
      ),
    })
    .nullable(),
});
export type Prefs = z.infer<typeof prefs>;
export const fresh: Prefs = {
  filter: { ...initial, position: "split" },
  compact: false,
  cases: [],
  stars: [],
  lists: [],
  recent: [],
  width: 390,
  alerts: [],
  screens: [],
  columns: ["price", "gap", "marketCap"],
  sort: "marketCap",
  desc: true,
  notes: [],
  selected: "",
  checkpoint: null,
};
const trackedFields = ["price", "value", "state", "method", "accession"] as const;
type Change = {
  ticker: string;
  field: (typeof trackedFields)[number] | "new" | "left";
  before: number | string | null;
  after: number | string | null;
};
export function checkpointChanges(rows: ScreenRow[], frozen: Prefs["checkpoint"]): Change[] {
  if (!frozen) return [];
  const prior = new Map(frozen.rows.map((r) => [r.ticker, r]));
  const result: Change[] = [];
  for (const row of rows) {
    const { ticker } = row;
    const old = prior.get(ticker);
    if (!old) result.push({ ticker, field: "new", before: null, after: null });
    else
      for (const field of trackedFields) {
        const before = old[field],
          after = row[field];
        if (before !== undefined && before !== after) result.push({ ticker, field, before, after });
      }
    prior.delete(ticker);
  }
  for (const ticker of prior.keys()) result.push({ ticker, field: "left", before: null, after: null });
  return result;
}
export function changes(rows: ScreenRow[], frozen: Prefs["checkpoint"]) {
  return checkpointChanges(rows, frozen).map(
    ({ ticker, field, before, after }) =>
      ticker +
      " · " +
      (field === "new"
        ? "New coverage"
        : field === "left"
          ? "Left coverage"
          : field + " " + (before ?? "—") + " → " + (after ?? "—")),
  );
}

const publicScreen = prefs.pick({ filter: true, selected: true, columns: true, sort: true, desc: true });
const workspaceView = publicScreen.extend({ compact: prefs.shape.compact, width: prefs.shape.width });
export type WorkspaceView = z.infer<typeof workspaceView>;

// A one-trip return from a company belongs to the current history entry, never to a shared URL.
const visit = z.object({
  version: z.string(),
  ticker: z.string().nullable(),
  checked: z.array(z.string()).max(COMPARE_LIMIT),
  evidence: z
    .object({
      ticker: z.string(),
      field: z.union([metric, z.enum(["dcf", "peers", "headline", "peerTest"])]),
      omitted: z
        .string()
        .regex(/^[A-Z0-9.-]{1,15}$/)
        .optional(),
    })
    .optional(),
  full: z.boolean(),
  top: z.number().nonnegative(),
  left: z.number().nonnegative(),
  preview: publicScreen.optional(),
});
export type MonitorVisit = z.infer<typeof visit>;
export type OpenEvidence = NonNullable<MonitorVisit["evidence"]>;

export function readVisit(value: unknown, version: string, rows: Pick<ScreenRow, "ticker">[]) {
  const parsed = visit.safeParse(value);
  if (!parsed.success || parsed.data.version !== version) return null;
  const { checked, ticker, preview, evidence } = parsed.data;
  if (new Set(checked).size !== checked.length || (preview && !shareable(preview.filter.scope))) return null;
  if (evidence && (evidence.field === "peerTest") !== !!evidence.omitted) return null;
  if (![ticker, evidence?.ticker, ...checked].every((t) => t == null || rows.some((row) => row.ticker === t)))
    return null;
  return parsed.data;
}

export function availableScope(p: Pick<Prefs, "lists">, scope: string) {
  return !scope.startsWith("List · ") || p.lists.some((list) => "List · " + list.name === scope);
}

// A removed list cannot be the active universe. Leave named screens intact for a future restored list.
export function activeFilter(p: Pick<Prefs, "lists">, filter: Prefs["filter"]) {
  return availableScope(p, filter.scope) ? normalizeFilter(filter) : { ...filter, scope: "All companies" };
}

export function shareable(scope: string) {
  return (
    Object.hasOwn(lists, scope) ||
    ["All companies", "Method gaps", "Review queue", "Sector models"].includes(scope)
  );
}
export function publicView(p: Prefs, current: string) {
  return shareable(p.filter.scope) ? publicScreen.parse({ ...p, selected: current }) : undefined;
}

export function screenQuery(p: Prefs, current: string) {
  const payload = publicView(p, current);
  if (!payload) return null;
  return new URLSearchParams({ screen: JSON.stringify(payload) });
}

export function readPreferences(raw: string | null, params: URLSearchParams) {
  let state = fresh;
  let previousView: WorkspaceView | null = null;
  let corrupt = false,
    invalidLink = false;
  if (raw !== null) {
    try {
      state = prefs.parse(JSON.parse(raw));
    } catch {
      // Leave unreadable private work intact until the owner chooses what to do with it.
      corrupt = true;
    }
  }
  if (params.has("screen")) {
    try {
      const shared = JSON.parse(params.get("screen")!);
      if (!shared || typeof shared !== "object" || Array.isArray(shared)) throw new Error();
      const view = publicScreen.parse({ ...fresh, ...shared });
      if (!shareable(view.filter.scope) || !Object.keys(shared).some((k) => Object.hasOwn(publicScreen.shape, k)))
        throw new Error();
      if (raw !== null && !corrupt)
        previousView = workspaceView.parse({ ...state, filter: activeFilter(state, state.filter) });
      state = { ...state, ...view };
    } catch {
      invalidLink = true;
    }
  }
  return { state: { ...state, filter: activeFilter(state, state.filter) }, previousView, corrupt, invalidLink };
}
export function restore(raw: string | null, params: URLSearchParams) {
  return readPreferences(raw, params).state;
}
