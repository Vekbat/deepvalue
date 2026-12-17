import { isDeepStrictEqual } from "node:util";
import { CONTAINMENT_STEPS } from "./containment";
import assert from "node:assert/strict";
import { z } from "zod";
import { digest } from "../../src/data/contentDigest";

const ciChecks={
  lint:"Run npm run lint",typecheck:"Run npm run typecheck",test:"Run npm test",build:"Run npm run build",
  snapshot:"Bind dispatched CI to the reviewed snapshot and Git tree",
  browser:"Verify browser journeys",
  exports:"Download and reconcile Excel workbooks",archive:"Run npm run memos:check"
};
export function ciReceipts(data:unknown,head:string) {
  const step=z.object({name:z.string(),conclusion:z.string().nullable(),started_at:z.string().nullable(),completed_at:z.string().nullable()});
  const [job]=z.array(z.object({name:z.literal("check"),head_sha:z.literal(head),conclusion:z.literal("success"),
    id:z.int().positive(),steps:z.array(step)})).length(1).parse(data);
  const matched=(name:string)=>{
    const rows=job.steps.filter(r=>r.name===name);
    assert(rows.length===1 && rows[0].conclusion==="success",name+" missing or failed");
    const ms=Date.parse(rows[0].completed_at!)-Date.parse(rows[0].started_at!);
    assert(Number.isFinite(ms)&&ms>=0);
    return {evidence:digest([head,job.id,rows[0]]),ms};
  };
  matched("Install Chromium and WebKit");
  matched('Run npm run market:reconcile -- --out "$RUNNER_TEMP/financials.json"');
  return Object.fromEntries(Object.entries(ciChecks).map(([key,name])=>[key,matched(name)]));
}

export function computationReceipts(data:unknown) {
  const completed=z.array(z.object({script:z.string(),ms:z.number().nonnegative()})).parse(data);
  // stageData records only subprocesses that returned successfully. Where containment changed the register after the
  // comparison (plan P4), the steps that read it ran once more (stageData CONTAINMENT_STEPS).
  const steps=["refresh/reconcile","universe/peer-multiples",
    "refresh/measure","refresh/measure","refresh/measure","refresh/measure","universe/peer-multiples",
    "universe/lens-figures","universe/report","universe/share-figures","briefs","briefs","buildTerminal","refresh/reconcile"];
  const scripts=completed.map(r=>r.script);
  assert(isDeepStrictEqual(scripts,steps) || isDeepStrictEqual(scripts,[...steps,...CONTAINMENT_STEPS]),"Unexpected stage steps "+scripts.join(", "));
  return digest(completed);
}
