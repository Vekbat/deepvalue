// =============================================================================
// CLAUDE, SERVER-SIDE
// The one place the app calls Claude. It runs only on the server: the key is
// read from the server's environment and never reaches the browser.
//
// Every call asks for an answer in a stated schema and checks the answer
// against that schema before anything else sees it.
// =============================================================================

import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";
import type { Usage } from "./spend";

/** The model used unless ANTHROPIC_MODEL names another: the one last checked in evals/README.md, so a copy with only a key set uses what was tested. */
export const DEFAULT_MODEL = "claude-sonnet-5-6";

type Environment = Record<string, string | undefined>;

/** True when the server has a credential for the Claude API. Without one the AI features show saved examples. */
export function aiConfigured(env: Environment = process.env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY?.trim() || env.ANTHROPIC_AUTH_TOKEN?.trim());
}

export const modelInUse = (env: Environment = process.env): string => env.ANTHROPIC_MODEL?.trim() || DEFAULT_MODEL;

export type AiFailureKind = "not-configured" | "refused" | "truncated" | "invalid" | "auth" | "rate-limited" | "unreachable" | "error";

export type AiResult<T> =
  | { ok: true; value: T; model: string; usage: Usage }
  /** `spent`: what an answer that could not be used was billed, when the service returned one. */
  | { ok: false; kind: AiFailureKind; message: string; spent?: { model: string; usage: Usage } };

const failure = (kind: AiFailureKind, message: string, spent?: { model: string; usage: Usage }): AiResult<never> => ({ ok: false, kind, message, ...(spent ? { spent } : {}) });

let shared: Anthropic | null = null;
/** One client for the server's lifetime. It reads its credential from the environment. */
const client = (): Anthropic => (shared ??= new Anthropic());

interface StructuredRequest<T> {
  /** Standing instructions. Identical on every call of one feature, so they are cached. */
  system: string;
  /** What changes from call to call. */
  user: string;
  schema: z.ZodType<T>;
  /** How hard the model should think. Set on every call: the model's own default is not assumed. */
  effort: "low" | "medium" | "high";
  maxTokens?: number;
  /** Stops the call when the visitor stops waiting (the upload's Stop button closes the request). */
  signal?: AbortSignal;
}

/**
 * Asks Claude for an answer in the given schema and returns it parsed and
 * checked, or says in plain words why there is no answer.
 */
export async function askStructured<T>(request: StructuredRequest<T>): Promise<AiResult<T>> {
  if (!aiConfigured()) {
    return failure("not-configured", "Live AI is unavailable. You can still view saved examples.");
  }

  const model = modelInUse();
  try {
    // Streamed, because a long filing can keep a request open past an HTTP timeout; only the final message is used.
    const message = await client()
      .beta.messages.stream({
        model,
        max_tokens: request.maxTokens ?? 16_000,
        // If the model declines on a safety classifier, the API re-runs the request on its default fallback model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        cache_control: { type: "ephemeral" },
        system: request.system,
        output_config: { effort: request.effort, format: zodOutputFormat(request.schema) },
        messages: [{ role: "user", content: request.user }],
      }, request.signal ? { signal: request.signal } : undefined)
      .finalMessage();

    const usage: Usage = {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cachedInputTokens: message.usage.cache_read_input_tokens ?? 0,
      // With caching on, most of the prompt is billed as a cache write, not as input.
      cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
    };
    const spent = { model: message.model, usage };

    if (message.stop_reason === "refusal") {
      return failure("refused", "The AI service declined this request.", spent);
    }
    // Cut off, even when what arrived happens to parse.
    if (message.stop_reason === "max_tokens" || (message.stop_reason as string) === "model_context_window_exceeded") {
      return failure("truncated", "The answer was cut off before it was complete. Try again with a shorter text.", spent);
    }

    // Sonnet 5.6 can stop because its answer never matched the schema (the SDK's types do not list this reason yet).
    if ((message.stop_reason as string) === "schema_enforcement_failed") {
      return failure("invalid", "The answer was not in the form asked for. Try again.", spent);
    }

    const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return failure("invalid", "The answer was not in the form asked for. Try again.", spent);
    }
    const checked = request.schema.safeParse(parsed);
    if (!checked.success) {
      return failure("invalid", "The answer did not match the form asked for. Try again.", spent);
    }

    return { ok: true, value: checked.data, model: message.model, usage };
  } catch (error) {
    // Most specific first. The SDK has already retried what retrying can fix.
    if (error instanceof Anthropic.APIUserAbortError || request.signal?.aborted) {
      return failure("error", "The request was stopped before the AI service answered.");
    }
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      return failure("auth", "The AI service rejected the server credentials.");
    }
    if (error instanceof Anthropic.RateLimitError) {
      return failure("rate-limited", "The AI service is busy. Wait a minute and try again.");
    }
    if (error instanceof Anthropic.APIConnectionError) {
      return failure("unreachable", "The AI service could not be reached. Check the server's connection and try again.");
    }
    if (error instanceof Anthropic.APIError) {
      console.error("[ai]", error.status, error.message);
      return failure("error", "The AI service returned an error. Try again.");
    }
    console.error("[ai]", error instanceof Error ? error.message : error);
    return failure("error", "The AI request failed. Try again.");
  }
}
