// The parts views (owned by the parts views builder): replace each with the kind's own component as it is built.

import { notBuiltViews } from "../kindShared/NotBuilt";
import type { KindViews } from "../kinds";

export const partsViews: KindViews = notBuiltViews("parts");
