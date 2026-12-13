import { z } from "zod";
import saved from "./yields.json";

// Values consumed by the models are decimal annual rates. The bond name is
// required outside USD so a missing observation can never acquire a US label.
const rate = z.strictObject({
  value: z.number().min(-0.05).max(0.5),
  asOf: z.iso.date(),
  source: z.string().min(1),
  url: z.url({ protocol: /^https$/ }),
});
const local = rate.extend({ bond: z.string().min(1) });
export const YieldTable = z.strictObject({ USD: rate, GBP: local, EUR: local, JPY: local, CAD: local, AUD: local, CHF: local });
export const yields = YieldTable.parse(saved);
