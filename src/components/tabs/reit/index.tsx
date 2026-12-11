// The reit views (owned by the reit views builder): replace each with the kind's own component as it is built.

import { notBuiltViews } from "../kindShared/NotBuilt";
import type { KindViews } from "../kinds";

export const reitViews: KindViews = notBuiltViews("reit");
