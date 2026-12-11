// The insurer views (owned by the insurer views builder): replace each with the kind's own component as it is built.

import { notBuiltViews } from "../kindShared/NotBuilt";
import type { KindViews } from "../kinds";

export const insurerViews: KindViews = notBuiltViews("insurer");
