// Preloaded into a child process (node --import): both model APIs answered from a file, and no real network. FAKE_MODELS
// names a JSON file: { drafts: { "m001-a1": <answer> }, verdicts: { "p1": <verdict> }, batch: "completed" | "in_progress",
// log: <path> }. Every call is written to the log. A poll's wait passes at once on the process's own clock.
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

const spec = JSON.parse(readFileSync(process.env.FAKE_MODELS, "utf8"));
let skew = 0;
const now = Date.now.bind(Date), wait = globalThis.setTimeout;
const Clock = globalThis.Date;
globalThis.Date = class extends Clock {
  constructor(...args) { if (args.length) super(...args); else super(now() + skew); }
  static now() { return now() + skew; }
};
globalThis.setTimeout = Object.assign((fn, ms, ...rest) => {
  if (!(ms > 1000 && ms <= 60_000)) return wait(fn, ms, ...rest);
  skew += ms;
  return wait(fn, 0, ...rest);
}, wait);

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const log = (line) => appendFileSync(spec.log, line + "\n");
/** What the reviewer's API was sent, kept beside the log so a later process can answer it. */
const SENT = spec.log + ".sent";
const batch = () => {
  const { file, metadata } = JSON.parse(readFileSync(SENT + ".batch", "utf8"));
  return { id: "batch_77", status: spec.batch, input_file_id: file, endpoint: "/v1/responses", metadata, output_file_id: spec.batch === "completed" ? "file-out" : null, error_file_id: null };
};
let drafts = [];

globalThis.fetch = async (url, init = {}) => {
  const u = String(url instanceof Request ? url.url : url), method = init.method?.toUpperCase() ?? "GET";
  log(`${method} ${u}`);
  if (u.includes("api.anthropic.com")) {
    const ended = { id: "msgbatch_1", type: "message_batch", processing_status: "ended", results_url: "https://api.anthropic.com/v1/messages/batches/msgbatch_1/results", request_counts: {} };
    if (method === "POST" && /\/v1\/messages\/batches(\?|$)/.test(u)) { drafts = JSON.parse(init.body).requests.map((r) => r.custom_id); log(`drafts ${drafts.join(" ")}`); return json(ended); }
    if (/\/results/.test(u)) {
      return new Response(drafts.map((id) => JSON.stringify({ custom_id: id, result: { type: "succeeded", message: { model: "claude-sonnet-5-6", stop_reason: "end_turn",
        content: [{ type: "text", text: JSON.stringify(spec.drafts[id.replace(/(-a\d)-[a-f0-9]+$/, "$1")] ?? spec.drafts.default) }], usage: { input_tokens: 6000, output_tokens: 1750 } } } })).join("\n") + "\n", { status: 200, headers: { "content-type": "application/x-jsonl" } });
    }
    return json(ended);
  }
  if (u.endsWith("/v1/files") && method === "POST") { writeFileSync(SENT, await init.body.get("file").text()); return json({ id: "file-in" }); }
  if (u.endsWith("/v1/batches") && method === "POST") { const body = JSON.parse(init.body); writeFileSync(SENT + ".batch", JSON.stringify({ file: body.input_file_id, metadata: body.metadata })); return json(batch()); }
  if (u.endsWith("/v1/batches/batch_77")) return json(batch());
  if (u.endsWith("/v1/files/file-out/content")) {
    const rows = readFileSync(SENT, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).map(({ custom_id, body }) => {
      const id = /^r\d+-a\d+-(.+)-[a-f0-9]{32}$/.exec(custom_id)[1];
      return JSON.stringify({ custom_id, error: null, response: { status_code: 200, body: { model: "gpt-6.3-astra-2026-11-20", status: "completed", reasoning: body.reasoning,
        output: [{ type: "message", status: "completed", content: [{ type: "output_text", text: JSON.stringify(spec.verdicts[id] ?? spec.verdicts.default) }] }],
        usage: { input_tokens: 9000, output_tokens: 1500, output_tokens_details: { reasoning_tokens: 1000 } } } } });
    });
    return new Response(rows.join("\n") + "\n", { status: 200 });
  }
  return json({}, 404);
};
