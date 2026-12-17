// =============================================================================
// MEMO LANE: THE REVIEWER, THROUGH THE OPENAI RESPONSES API
// A small adapter: one request per memo, the model and its reasoning effort from
// the lane's settings, the verdict schema in strict structured-output mode and
// nothing stored on the provider's side. The model's API name and price were
// not confirmed when this was written (docs/memos.md, "Memo lane"); the lane
// refuses to call it until the owner sets a price for exactly this model id.
// The key is read once, from the environment of the one step that has it, and
// is never logged or put in an error message.
// =============================================================================

import type { Reviewer } from "../config";
import { NO_USAGE, type TokenUsage } from "../budget";
import { VERDICT_JSON_SCHEMA } from "../review";
import type { FailureKind, Job, Outcome, ReviewProvider } from "./types";

const ENDPOINT = "https://api.openai.com/v1/responses";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

interface ResponseBody {
  status?: string;
  incomplete_details?: { reason?: string } | null;
  error?: { code?: string } | null;
  output?: { type?: string; content?: { type?: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

const usageOf = (body: ResponseBody): TokenUsage => ({
  // Cached input is counted at the full input price: the reviewer's cache price is not known.
  inputTokens: body.usage?.input_tokens ?? 0,
  outputTokens: body.usage?.output_tokens ?? 0,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
});

/** A response body as an outcome. */
export function readResponse(id: string, body: ResponseBody): Outcome {
  const usage = usageOf(body);
  const fail = (kind: FailureKind, message: string): Outcome => ({ id, ok: false, kind, message, usage });
  if (body.status === "incomplete") {
    const reason = body.incomplete_details?.reason;
    return reason === "content_filter" ? fail("refused", "The reviewer declined") : fail("truncated", `The review was incomplete (${reason ?? "no reason given"})`);
  }
  if (body.status !== "completed") return fail("errored", `The review ended with status ${body.status ?? "none"}`);
  const content = (body.output ?? []).filter((item) => item.type === "message").flatMap((item) => item.content ?? []);
  if (content.some((part) => part.type === "refusal")) return fail("refused", "The reviewer declined");
  const text = content.filter((part) => part.type === "output_text").map((part) => part.text ?? "").join("");
  try {
    return { id, ok: true, value: JSON.parse(text), usage };
  } catch {
    return fail("invalid", "The review was not JSON");
  }
}

export interface ReviewerOptions {
  /** How the adapter waits before handing back a rate limit or server error, so the lane's one retry can succeed. */
  sleep?: (ms: number) => Promise<void>;
}

export function responsesReviewer(reviewer: Reviewer, apiKey: string, fetchImpl: Fetch = fetch, options: ReviewerOptions = {}): ReviewProvider {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  return {
    async review(job: Job): Promise<Outcome> {
      let response: Response;
      try {
        response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            model: reviewer.model,
            instructions: job.system,
            input: job.user,
            reasoning: { effort: reviewer.effort },
            max_output_tokens: reviewer.maxOutputTokens,
            store: false,
            text: { format: { type: "json_schema", name: "memo_review", strict: true, schema: VERDICT_JSON_SCHEMA } },
          }),
          signal: AbortSignal.timeout(reviewer.timeoutMs),
        });
      } catch (error) {
        const timeout = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
        return { id: job.id, ok: false, kind: timeout ? "timeout" : "errored", message: timeout ? "The review timed out" : "The reviewer could not be reached", usage: NO_USAGE };
      }
      if (!response.ok) {
        // A failed request is not billed; nothing from its body is kept.
        await response.body?.cancel().catch(() => undefined);
        const kind: FailureKind = response.status === 401 || response.status === 403 ? "auth"
          : response.status === 400 || response.status === 404 || response.status === 422 ? "invalid-request" : "errored";
        if (kind === "errored") {
          // Rate limited or a server error: wait as asked, at most a minute, before the lane retries.
          const after = Number(response.headers.get("retry-after"));
          await sleep(Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : 10_000, 60_000));
        }
        return { id: job.id, ok: false, kind, message: `The reviewer returned HTTP ${response.status}`, usage: NO_USAGE };
      }
      let body: ResponseBody;
      try {
        body = (await response.json()) as ResponseBody;
      } catch {
        return { id: job.id, ok: false, kind: "invalid", message: "The reviewer's response was not JSON", usage: NO_USAGE };
      }
      return readResponse(job.id, body);
    },
  };
}
