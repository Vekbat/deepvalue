import { z } from "zod";
import { initial } from "./filters";
import { METRICS, type ScreenRow } from "./catalog";
const metric = z.enum(METRICS);
const sortKey = z.union([metric, z.literal("ticker")]);
const threshold = z.object({
  ticker: z.string(),
  field: metric,
  limit: z.number(),
  direction: z.enum(["above", "below"]),
  anchor: z.number(),
});
const filter = z.object({
  symbols: z.array(z.string().regex(/^[A-Z][A-Z0-9.-]{0,11}$/)).min(1).max(4).optional(),
  scope: z.string(),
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
  cases: z.array(savedCase).default([]),
  selected: z.string(),
  width: z.number().min(300).max(540).default(360),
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
  filter: initial,
  cases: [],
  stars: [],
  lists: [],
  recent: [],
  width: 360,
  alerts: [],
  screens: [],
  columns: ["price", "evEbitda", "growth", "margin", "gap"],
  sort: "ticker",
  desc: false,
  notes: [],
  selected: "APD",
  checkpoint: null,
};
export function changes(rows: ScreenRow[], frozen: Prefs["checkpoint"]) {
  const prior = new Map(frozen?.rows.map((r) => [r.ticker, r]));
  if (!frozen) return [];
  return rows
    .flatMap((r) => {
      const old = prior.get(r.ticker);
      if (!old) return [r.ticker + " · New coverage"];
      return (["price", "value", "state", "method", "accession"] as const).flatMap((field) =>
        old[field] === undefined || old[field] === r[field]
          ? []
          : [r.ticker + " · " + field + " " + (old[field] ?? "—") + " → " + (r[field] ?? "—")],
      );
    })
    .concat(
      frozen.rows.filter((r) => !rows.some((t) => t.ticker === r.ticker)).map((r) => r.ticker + " · Left coverage"),
    );
}
export function restore(raw: string | null, params: URLSearchParams) {
  let state = fresh;
  try {
    state = prefs.parse(JSON.parse(raw ?? ""));
  } catch {}
  if (params.has("screen")) {
    try {
      // A link from Markets only specifies membership and the selected company.
      // Keep the reader's columns and ordering unless the shared screen supplies its own.
      const { filter, selected, columns, sort, desc } = prefs.parse({
        ...fresh,
        columns: state.columns,
        sort: state.sort,
        desc: state.desc,
        ...JSON.parse(params.get("screen")!),
      });
      return { ...state, filter, selected, columns, sort, desc };
    } catch {
      return state;
    }
  }
  return state;
}
