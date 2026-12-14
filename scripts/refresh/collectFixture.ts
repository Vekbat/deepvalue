import { strict as assert } from "node:assert";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { MarketManifest } from "../../src/data/marketStatus";
import { fixture } from "./fixture";
import { freeze } from "./frozen";

const home=process.env.DEEP_REHEARSAL;
assert(home && resolve(home,"stage")===process.cwd() && !existsSync(".env.local") &&
  process.env.DATA_MODE==="demo" && process.env.NODE_OPTIONS?.includes("offline.cjs"));
const base=readFileSync(join(home,".isolated"),"utf8");
const prior=MarketManifest.parse(JSON.parse(readFileSync(".generated/market.json","utf8")));
const input=fixture();
assert.equal(input.origin,"fixture");
console.log(freeze(join(home,"frozen"),base,prior.id,input));
