import { writeFileSync } from "node:fs";
import { buildSnapshot } from "../../src/terminal/data";
import assert from "node:assert/strict";
import { resolve } from "node:path";

assert((process.env.DEEP_REHEARSAL && process.cwd() === resolve(process.env.DEEP_REHEARSAL,"stage")) ||
  (process.env.DEEP_LIVE_STAGE === process.cwd() && process.env.NODE_OPTIONS?.includes("offline.cjs") &&
    process.env.DATA_MODE === "demo" && !process.env.SEC_CONTACT_EMAIL && !process.env.GH_TOKEN));
// An intermediate measurement, never published: withheld issuers keep their
// model values so each input group's attribution stays complete through a hold.
void buildSnapshot({holds:false}).then(s=>writeFileSync(".generated/terminal.json",JSON.stringify(s)));
