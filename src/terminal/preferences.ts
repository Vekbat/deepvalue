import { z } from "zod";
import { initial } from "./filters";
import { METRICS, type ScreenRow } from "@/components/landing/screen";
const metric = z.enum(METRICS);
const filter = z.object({
  scope: z.string(),
  text: z.string(),
  maxEV: z.string(),
  minGrowth: z.string(),
  hideReview: z.boolean(),
});
export const prefs = z.object({
  filter,
  selected: z.string(),
  stars: z.array(z.string()),
  columns: z.array(metric).min(1),
  sort: z.union([metric, z.literal("ticker")]),
  desc: z.boolean(),
  screens: z.array(z.object({ name: z.string(), filter, columns: z.array(metric).min(1) })),
  notes: z.array(z.object({ ticker: z.string(), body: z.string(), version: z.string() })),
  checkpoint: z
    .object({
      key: z.string(),
      date: z.string().nullable(),
      rows: z.array(
        z.object({
          ticker: z.string(),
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
  stars: [],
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
      return (["price", "value", "state", "method"] as const).flatMap((field) =>
        old[field] === r[field] ? [] : [r.ticker + " · " + field + " " + (old[field] ?? "—") + " → " + (r[field] ?? "—")],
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
      const { filter, selected, columns, sort, desc } = prefs.parse({ ...fresh, ...JSON.parse(params.get("screen")!) });
      return { ...state, filter, selected, columns, sort, desc };
    } catch {
      return state;
    }
  }
  return state;
}
