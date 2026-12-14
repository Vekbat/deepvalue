import { writeFileSync } from "node:fs";
import { buildSnapshot } from "../../src/terminal/data";
import assert from "node:assert/strict";
import { resolve } from "node:path";

assert(process.env.DEEP_REHEARSAL && process.cwd() === resolve(process.env.DEEP_REHEARSAL,"stage"));
void buildSnapshot().then(s=>writeFileSync(".generated/terminal.json",JSON.stringify(s)));
