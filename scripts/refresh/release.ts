import { z } from "zod";
import { Candidate, commit, verdict } from "./contract";
import { digest } from "../../src/data/contentDigest";
import { type PublicationPolicy } from "./contract";

const deployment = z.string().regex(/^dpl_[a-zA-Z0-9]{8,80}$/);
const snapshot = z.string().regex(/^[a-f0-9]{64}$/);
const phases = ["collected","validated","proposed","merged","staged","promotion-pending","promoted","verified","failed","held","no-change","rollback-pending","rolled-back"] as const;
export const Release = z.strictObject({
  schema:z.literal(1), id:snapshot, key:z.string().regex(/^[a-f0-9]{16}$/), session:z.iso.date(), prior:snapshot,
  evidence:snapshot, phase:z.enum(phases), at:z.iso.datetime(), previousDeployment:deployment, base:commit,
  checks:snapshot, publicVerification:snapshot.optional(),
  head:commit.optional(), pr:z.number().int().positive().optional(), merged:commit.optional(), staged:deployment.optional(),
}).refine(r => {
  if (["collected","validated"].includes(r.phase)) return !r.head && !r.pr && !r.merged && !r.staged;
  if (["proposed","merged","staged","promotion-pending","promoted","verified","rollback-pending","rolled-back"].includes(r.phase)) {
    if (!r.head || !r.pr) return false;
    if (r.phase === "proposed") return !r.merged && !r.staged;
    if (!r.merged) return false;
    if (r.phase === "merged") return !r.staged;
    if (!r.staged || r.staged === r.previousDeployment) return false;
    if (["verified","rolled-back"].includes(r.phase)) return !!r.publicVerification;
  }
  return true;
});
export type Release = z.infer<typeof Release>;
type Proposal = { pr:number;head:string;base:string;tree:string;pathsHash:string;checks:"passed"|"waiting"|"failed" };
type Deployment = { id:string;sha:string;tree:string;production:boolean;ready:boolean;ci:"waiting"|"passed"|"failed" };
type Guard = { lock:boolean; protectedMain:boolean; automaticAlias:boolean; publish:boolean; reportOnly:boolean; trusted:boolean };
export interface ReleasePort {
  // CAS the latest record, using a durable store shared with ordinary code releases.
  load(id:string):Promise<Release|undefined>;
  append(prior: Release|undefined, next: Release):Promise<void>;
  guard():Promise<Guard>;
  policy():Promise<PublicationPolicy>;
  alias():Promise<string>;
  main():Promise<string>;
  proposal(id:string):Promise<Proposal|null>;
  propose(candidate:Candidate):Promise<Proposal>;
  merge(pr:number,base:string,head:string):Promise<void>;
  merged(pr:number):Promise<{sha:string;tree:string;head:string;parent:string}|null>;
  deployment(sha:string):Promise<Deployment|null>;
  stage(sha:string):Promise<void>;
  // The adapter must own an exclusive production lock and check current alias
  // ownership at dispatch. Do not retry a write on an indeterminate response.
  assign(from:string,to:string):Promise<void>;
  smoke(id:string, sha:string, key:string, snapshot:string, publicDomain:boolean):Promise<boolean>;
  suspend():Promise<void>;
}
export class Pending extends Error {}
export class Conflict extends Error {}
function requireMatch(ok:unknown,reason:string):asserts ok { if (!ok) throw new Conflict(reason); }

// No network client or credential is accepted from candidate data. The trusted
// caller supplies the port and the prior verified receipt independently.
export async function release(raw:unknown, last:Release, io:ReleasePort) {
  const c = Candidate.parse(raw);
  const prior = Release.parse(last);
  requireMatch(prior.phase === "verified" && prior.staged && prior.merged && prior.id === c.run.prior &&
    prior.key === c.previous.key && prior.session === c.previous.date,"Unverified baseline");
  const good = prior.staged, goodSha = prior.merged;
  const id = c.snapshot.id, base = c.run.base;
  const checks = digest(c.checks.map(({step,evidence,result,snapshot,tree})=>({step,evidence,result,snapshot,tree}))
    .sort((a,b)=>a.step.localeCompare(b.step)));
  const evidence = digest({tree:c.tree,paths:c.pathsHash,id,base,prior:prior.id,cutoff:c.run.cutoff,checks,
    correction:c.run.correction ?? null,review:c.review,findings:c.findings});
  const verification = (deployment:string,sha:string,key:string,id:string) => digest({deployment,sha,key,id,passed:true});
  const guard = async () => {
    const g = await io.guard();
    requireMatch(verdict(c,await io.policy()).decision === "ready","Policy changed");
    requireMatch(g.lock && g.trusted && g.protectedMain && !g.automaticAlias && g.publish && !g.reportOnly, "Interlock");
  };
  const baselineSmoke = () => io.smoke(good,goodSha,prior.key,prior.id,true);
  if (id===prior.id) {
    requireMatch(verdict(c,await io.policy()).decision==="no-change","Invalid replay");
    requireMatch(await io.main() === base && await io.alias() === good && await baselineSmoke() && await io.alias() === good, "No-change evidence");
    return "no-change";
  }
  let record = await io.load(id);
  if (record) {
    record = Release.parse(record);
    requireMatch(record.evidence === evidence && record.checks === checks && record.id === id && record.key === c.snapshot.key &&
      record.previousDeployment === good && record.base === base && record.prior === prior.id && record.session === c.snapshot.date,
      "Changed retry inputs");
    requireMatch(!["rolled-back","failed","held","no-change"].includes(record.phase), "Suspended release");
  }
  const save = async (phase:Release["phase"], updates:Partial<Release> = {}) => {
    const next = Release.parse({schema:1,id,key:c.snapshot.key,session:c.snapshot.date,prior:prior.id,evidence,checks,
      previousDeployment:good,base,...record,...updates,phase,at:new Date().toISOString()});
    await io.append(record,next);
    record = next;
    return next;
  };
  // Capability to undo our own interrupted promotion is narrower than
  // capability to publish. A kill switch must never strand a broken release.
  const recoveryLock = async () => {
    const g = await io.guard();
    requireMatch(g.lock && g.trusted && !g.automaticAlias,"Recovery lock unavailable");
    return g;
  };
  const restore = async (bad:string) => {
    await recoveryLock();
    await io.suspend();
    const owner = await io.alias();
    if (owner === bad) {
      const policy = await io.guard();
      requireMatch(policy.lock && policy.trusted && !policy.automaticAlias && await io.alias() === bad,"Rollback conflict");
      await io.assign(bad,good);
    }
    requireMatch(await io.alias() === good && await baselineSmoke() && await io.alias() === good,"Restore unverified");
    await save("rolled-back",{publicVerification:verification(good,goodSha,prior.key,prior.id)});
    throw new Conflict("Restored previous deployment. Publication suspended.");
  };
  if (record?.phase === "rollback-pending") return restore(deployment.parse(record.staged));
  // An interrupted assignment can return directly to finish(). A green
  // browser check cannot establish that earlier checks are still valid.
  const stillVerified = async (bad:string,sha:string) => {
    if (!record?.pr || record.staged !== bad || record.merged !== sha) return false;
    const [p, m, d] = await Promise.all([io.proposal(id), io.merged(record.pr), io.deployment(sha)]);
    return p?.checks === "passed" && p.pr === record.pr && p.base === base && p.head === record.head &&
      p.tree === c.tree && p.pathsHash === c.pathsHash && m?.sha === sha && m.head === p.head &&
      m.parent === base && m.tree === c.tree && d?.sha === sha && d.id === bad && d.production &&
      d.tree === c.tree && d.ready && d.ci === "passed";
  };
  const finish = async (bad:string,sha:string) => {
    await recoveryLock();
    requireMatch(await io.alias()===bad,"Alias changed before public verification");
    if(record?.phase!=="promoted") await save("promoted");
    const ok = await io.smoke(bad,sha,c.snapshot.key,id,true).catch(()=>false);
    const lineage = ok && await stillVerified(bad,sha).catch(()=>false);
    const g = await recoveryLock();
    const allowed=g.publish && !g.reportOnly && g.protectedMain &&
      await io.policy().then(p=>verdict(c,p).decision==="ready").catch(()=>false);
    if(!lineage || !allowed || await io.main()!==sha) {
      await save("rollback-pending");
      return restore(bad);
    }
    requireMatch(await io.alias()===bad,"Superseded during verification");
    await save("verified",{publicVerification:verification(bad,sha,c.snapshot.key,id)});
    return "verified" as const;
  };
  if(record?.phase==="promotion-pending" || record?.phase==="promoted") {
    const owner=await io.alias();
    if(owner===record.staged) return finish(deployment.parse(owner),commit.parse(record.merged));
    requireMatch(owner===good && record.phase==="promotion-pending","Alias changed during interruption");
  }
  const decision = verdict(c,await io.policy());
  if (decision.decision === "retry") throw new Pending("Reconcile before retry");
  requireMatch(decision.decision !== "hold",decision.reasons.join(", "));
  if (record?.phase === "verified") {
    requireMatch(await io.main() === record.merged && await io.alias() === record.staged && await io.smoke(deployment.parse(record.staged),commit.parse(record.merged),record.key,id,true) &&
      await io.alias() === record.staged && await io.main() === record.merged,
      "Verified deployment no longer current");
    return "verified";
  }

  try {
    await guard();
    if (!record) {
      requireMatch(await io.alias() === good && await io.main() === base && await baselineSmoke(),"Stale release base");
      await save("collected");
    }
    if (record?.phase === "collected") await save("validated");
    let p = await io.proposal(id);
    if (!p) {
      requireMatch(!record?.head && await io.alias() === good && await io.main() === base,"Lost proposal or changed base");
      await guard();
      p = await io.propose(c);
    }
    requireMatch(p.tree === c.tree && p.pathsHash === c.pathsHash && p.base === base &&
      (!record?.head || record.head === p.head && record.pr === p.pr),"Candidate tree, base or head changed");
    if (!record?.head) await save("proposed",{head:p.head,pr:p.pr});
    if (p.checks === "waiting") throw new Pending("Checks pending");
    requireMatch(p.checks === "passed","Failed CI or preview");
    let m = await io.merged(p.pr);
    if (!m) {
      requireMatch(!record?.merged && await io.alias() === good && await io.main() === base, "Main advanced");
      await guard();
      await io.merge(p.pr,base,p.head);
      m = await io.merged(p.pr);
      if (!m) throw new Pending("Merge unresolved");
    }
    requireMatch(m.parent === base && m.head === p.head && m.tree === c.tree && await io.main() === m.sha &&
      (!record?.merged || record.merged === m.sha), "Unverified merge");
    if (!record?.merged) await save("merged",{merged:m.sha});
    let d = await io.deployment(m.sha);
    if (!d) {
      requireMatch(!record?.staged && await io.alias() === good, "Lost stage or alias changed");
      await guard();
      await io.stage(m.sha);
      d = await io.deployment(m.sha);
    }
    requireMatch(!d || d.ci !== "failed", "Main CI or production build failed");
    if (!d || !d.ready || d.ci === "waiting") throw new Pending("Build unresolved");
    requireMatch(d.sha === m.sha && d.tree === c.tree && d.production && d.ci === "passed" && d.id !== good &&
      (!record?.staged || record.staged === d.id),"Unverified deployment");
    if (!record?.staged) await save("staged",{staged:d.id});
    const owner = await io.alias();
    if (owner === d.id) {
      // Already-promoted retries returned through finish() before any forward work.
      requireMatch(record?.phase === "promotion-pending", "Unexpected automatic promotion");
    } else {
      requireMatch(owner === good,"Alias race");
      requireMatch(await io.smoke(d.id,m.sha,c.snapshot.key,id,false),"Staged smoke failed");
      const preview = await io.proposal(id);
      requireMatch(preview && preview.pr===p.pr && preview.head===p.head && preview.tree===p.tree &&
        preview.base===base && preview.pathsHash===p.pathsHash,"Superseded preview");
      if (preview.checks === "waiting") throw new Pending("Checks pending");
      requireMatch(preview.checks === "passed","Preview failed after staging");
      const current=await io.deployment(m.sha);
      requireMatch(current && current.id===d.id && current.production && current.sha===m.sha && current.tree===c.tree &&
        current.ready && current.ci==="passed","Production checks no longer valid");
      if (record?.phase !== "promotion-pending") await save("promotion-pending");
      await guard();
      requireMatch(await io.main() === m.sha && await io.alias() === good,"Release superseded");
      await io.assign(good,d.id);
    }
    return finish(d.id,m.sha);
  } catch (error) {
    if (error instanceof Conflict && record && !["promotion-pending","promoted","rollback-pending","rolled-back","verified"].includes(record.phase)) await save("held");
    throw error;
  }
}
