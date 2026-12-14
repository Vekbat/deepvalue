import { z } from "zod";

export const MarketManifest = z.strictObject({
  schema: z.literal(1),
  id: z.string().regex(/^[a-f0-9]{64}$/),
  key: z.string().regex(/^[a-f0-9]{16}$/),
  date: z.iso.date(),
  treasury: z.iso.date(),
  membership: z.iso.date(),
  betaWeek: z.iso.date(),
  companies: z.number().int().positive(),
  outsidePeers: z.number().int().nonnegative(),
  reviewed: z.number().int().nonnegative(),
  local: z.number().int().nonnegative(),
  pointInTime: z.literal(false),
}).refine(m => m.local + m.reviewed === m.companies && m.treasury <= m.date && m.betaWeek <= m.date);
export const MarketStatus = MarketManifest.safeExtend({
  expected: z.iso.date().nullable(),
  status: z.enum(["current", "overdue", "unknown"]),
  revision: z.string().regex(/^[a-f0-9]{40}$/).nullable(),
});
