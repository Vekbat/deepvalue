import { createHash } from "node:crypto";

export const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
// Never sort positional arrays (e.g. a filing index is an offset). Sort keyed
// records here and unordered collections by their stable ID at the boundary.
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object") {
    const fields = Object.entries(value).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
    return "{" + fields.map(([k,v]) => JSON.stringify(k) + ":" + canonical(v)).join(",") + "}";
  }
  if (value === undefined || (typeof value === "number" && !Number.isFinite(value))) throw Error("Invalid digest input");
  return JSON.stringify(value);
}
export const digest = (value: unknown) => sha(canonical(value));
export function economicHash(json: string) {
  const stamps = new Set(["retrievedAt","retrieved","capturedAt","written"]);
  const value = JSON.parse(json,(k,v) => stamps.has(k) ? undefined : v);
  if (Array.isArray(value?.entries) && value.entries.every((x: {ticker?:string}) => x.ticker))
    value.entries.sort((a:{ticker:string},b:{ticker:string}) => a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0);
  return digest(value);
}
