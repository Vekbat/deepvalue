import { z } from "zod";
import { target, CALENDAR, ZONE } from "../../src/data/reference/exchangeCalendar";
import { MarketManifest } from "../../src/data/marketStatus";
import { digest } from "../../src/data/contentDigest";
import { publicPolicy } from "./policy";

const id = z.string().regex(/^[a-f0-9]{64}$/);
export const commit = z.string().regex(/^[a-f0-9]{40}$/);
const time = z.iso.datetime();
const token = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);
export const modes = ["replay","dry-run","rehearsal","weekly","investigate","recovery"] as const;
export const Run = z.strictObject({
  schema:z.literal(1), runId:token, attempt:z.number().int().positive(), mode:z.enum(modes),
  friday:z.iso.date(),session:z.iso.date(),close:time,cutoff:time,timezone:z.literal(ZONE),calendar:z.literal(CALENDAR),
  collected:time,base:commit,prior:id,policy:z.literal("deterministic-v1"),correction:z.string().trim().min(10).max(200).optional(),
}).refine(r => {
  let expected;
  try { expected = target(r.friday); } catch { return false; }
  return r.session === expected.session && r.close === expected.close && r.cutoff === expected.cutoff &&
    (r.mode !== "weekly" || Date.parse(r.collected) >= Date.parse(r.cutoff));
});
export type Run = z.infer<typeof Run>;

export const Source = z.strictObject({
  issuer:token, security:token, ticker:token, venue:token, provider:token, series:z.string().min(1).max(120),
  accession:z.string().regex(/^\d{10}-\d{2}-\d{6}$/).optional(), tag:z.string().max(200).optional(),
  observation:z.iso.date(),published:time.nullable(),retrieved:time,currency:z.string().regex(/^[A-Z]{3}$/),
  units:token, scale:z.number().positive(),adjustments:z.string().min(1).max(160),digest:id,
  lagDays:z.number().int().nonnegative(),exception:z.string().min(1).max(300).nullable(),
}).refine(s => (!s.accession || !!s.tag) && (!s.published || Date.parse(s.published) <= Date.parse(s.retrieved)));

export const Reviewer = z.strictObject({
  snapshot:id,scope:token,evidence:z.array(id).min(1),expected:z.string().min(1),actual:z.string().min(1),
  severity:z.enum(["info","material"]),recommendation:z.enum(["accept","hold"]),gaps:z.array(z.string().min(1)),
  effort:z.enum(["low","medium","high"]),
});

export const checks = ["lineage","rights","calendar","membership","filings","text","prices","actions","peers",
  "minorities","rates","betas","multiples","lens","financials","moves","memos","archive","lint","typecheck",
  "test","build","snapshot","browser","exports","tree"] as const;
const step = z.enum(checks);
const provider = z.string().regex(/^[A-Za-z][A-Za-z0-9. -]{0,79}$/);
export const Finding = z.strictObject({
  step, security: token.nullable(), source: token, reason:z.string().min(1).max(300),
  old:z.union([z.string(),z.number(),z.null()]), next:z.union([z.string(),z.number(),z.null()]),
  severity:z.enum(["info","retry","hold"]), retryable:z.boolean(),
}).refine(f => f.retryable === (f.severity === "retry"));
export type Finding = z.infer<typeof Finding>;
export const Check = z.strictObject({
  step, result:z.enum(["passed","failed","skipped","timeout"]), evidence:id, snapshot:id, tree:commit,
  ms:z.number().nonnegative(), attempts:z.number().int().min(1).max(3),
});
export const Candidate = z.strictObject({
  run:Run, snapshot:MarketManifest, previous:MarketManifest, tree:commit, pathsHash:id,
  origin:z.enum(["live","fixture","saved"]), partial:z.boolean(), findings:z.array(Finding),
  checks:z.array(Check), approvedProviders:z.array(provider), requiredProviders:z.array(provider).min(1),
  review:Reviewer.nullable(), reviewRequired:z.boolean(),
});
export type Candidate = z.infer<typeof Candidate>;
export type Decision = "ready" | "no-change" | "retry" | "hold";
export type Verdict = {decision:Decision;reasons:string[]};
// The promoter supplies the reviewed policy. A candidate cannot claim that
// fewer providers are needed, or grant rights to itself in a report.
export type PublicationPolicy = { required: readonly string[]; approved: ReadonlySet<string> };
export function verdict(raw:unknown, policy:PublicationPolicy = publicPolicy):Verdict {
  const parsed = Candidate.safeParse(raw);
  if (!parsed.success) return {decision:"hold",reasons:["Invalid or missing release evidence"]};
  const c = parsed.data, {run:r,snapshot:s,previous:p} = c;
  const reasons:string[] = [];
  if (r.mode !== "weekly" || c.origin !== "live" || c.partial) reasons.push("Non-production inputs");
  if (r.prior !== p.id || s.date !== r.session || s.membership > r.session || s.date < p.date) reasons.push("Snapshot lineage or dates");
  if (s.date === p.date && s.id !== p.id && !r.correction) reasons.push("Correction reason required");
  if (s.id === p.id && (s.key !== p.key || digest(s) !== digest(p))) reasons.push("Conflicting replay");
  if (!policy.required.length || c.requiredProviders.length !== policy.required.length ||
    new Set(c.requiredProviders).size !== c.requiredProviders.length || new Set(c.approvedProviders).size !== c.approvedProviders.length ||
    policy.required.some(x => !c.requiredProviders.includes(x) || !c.approvedProviders.includes(x) || !policy.approved.has(x)) ||
    c.approvedProviders.some(x => !policy.approved.has(x))) reasons.push("Public redistribution rights missing");
  if (s.id !== p.id && s.date !== p.date && s.key === p.key) reasons.push("Stale Terminal key");
  if (s.membership < p.membership || s.treasury < p.treasury || s.betaWeek < p.betaWeek)
    reasons.push("Source date regression");
  for (const name of checks) {
    const found = c.checks.filter(x => x.step === name);
    if (found.length !== 1 || found[0].result !== "passed" || found[0].tree !== c.tree || found[0].snapshot !== s.id)
      reasons.push(name + " missing, failed or mismatched");
  }
  if (c.reviewRequired && !c.review || c.review && (c.review.snapshot !== s.id || c.review.gaps.length ||
      c.review.recommendation !== "accept" || c.review.severity === "material" ||
      c.review.evidence.some(e => !c.checks.some(x => x.evidence === e)))) reasons.push("Unresolved review");
  reasons.push(...c.findings.filter(f => f.severity === "hold").map(f => [f.step+" hold",f.security,f.reason].filter(Boolean).join(" ")));
  if (reasons.length) return {decision:"hold", reasons};
  const retry = c.findings.filter(f => f.retryable).map(f => f.step + " delayed");
  if (retry.length) return {decision:"retry",reasons:retry};
  return {decision:s.id === p.id ? "no-change" : "ready",reasons:[]};
}
