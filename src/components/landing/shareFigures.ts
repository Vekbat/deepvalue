import { z } from "zod";
import generated from "@/data/share-figures.json";

const figures = z.strictObject({
  asOf: z.iso.date(),
  bars: z.array(z.strictObject({
    label: z.string().min(1).max(40), low: z.number(), high: z.number(), context: z.boolean().optional(),
  }).refine(bar => bar.low <= bar.high)).length(4),
  computed: z.number(),
  revenueMillions: z.number(),
  margin: z.number(),
  growth: z.number(),
}).parse(generated);

export const { asOf: SHARE_DATE, bars: SHARE_BARS, computed: SHARE_COMPUTED } = figures;
export const SHARE_EXAMPLES = [
  figures.revenueMillions.toLocaleString("en-US"),
  (100 * figures.margin).toFixed(1) + "%",
  (100 * figures.growth).toFixed(2) + "%",
];
