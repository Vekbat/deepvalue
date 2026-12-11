// The bank views (owned by the bank views builder): replace each with the kind's own component as it is built.

import { notBuiltViews } from "../kindShared/NotBuilt";
import type { KindViews } from "../kinds";

export const bankViews: KindViews = notBuiltViews("bank");
