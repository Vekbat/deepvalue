import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { askStructured, DEFAULT_MODEL } from "@/ai/client";
import { listPrice } from "@/ai/spend";

vi.mock("server-only", () => ({}));

const Answer = z.object({ name: z.string() });
const sent = vi.fn();

/** The API's final message, with the given stop reason. */
function answer(stop: string, text = '{"name":"Acme"}') {
  const messages = Object.getPrototypeOf(new Anthropic({ apiKey: "test" }).beta.messages) as { stream: unknown };
  vi.spyOn(messages as { stream: () => unknown }, "stream").mockImplementation(((body: unknown) => {
    sent(body);
    return { finalMessage: async () => ({ model: DEFAULT_MODEL, stop_reason: stop, content: [{ type: "text", text }], usage: { input_tokens: 10, output_tokens: 5 } }) };
  }) as never);
}

beforeEach(() => { vi.stubEnv("ANTHROPIC_API_KEY", "test"); vi.stubEnv("ANTHROPIC_MODEL", ""); sent.mockClear(); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const ask = () => askStructured({ system: "S", user: "U", schema: Answer, effort: "low" });

it("asks Sonnet 5.6 by default, at the effort given and with nothing the model refuses", async () => {
  answer("end_turn");
  expect(await ask()).toMatchObject({ ok: true, value: { name: "Acme" }, model: "claude-sonnet-5-6" });
  const body = sent.mock.calls[0]![0] as Record<string, unknown>;
  expect(body).toMatchObject({ model: "claude-sonnet-5-6", output_config: { effort: "low" } });
  for (const field of ["thinking", "tool_choice", "temperature", "top_p", "top_k"]) expect(body).not.toHaveProperty(field);
});

it("discards an answer that stopped because it did not match the schema, even one that parses", async () => {
  answer("schema_enforcement_failed");
  expect(await ask()).toMatchObject({ ok: false, kind: "invalid" });
});

it("reports what an unusable answer cost, and calls a full context window a cut-off answer", async () => {
  const spent = { model: DEFAULT_MODEL, usage: { inputTokens: 10, outputTokens: 5 } };
  answer("model_context_window_exceeded");
  expect(await ask()).toMatchObject({ ok: false, kind: "truncated", spent });
  answer("max_tokens");
  expect(await ask()).toMatchObject({ ok: false, kind: "truncated", spent });
  answer("end_turn", '{"name":1}');
  expect(await ask()).toMatchObject({ ok: false, kind: "invalid", spent });
});

it("prices the default model and the model its declined requests can fall back to", () => {
  expect(listPrice(DEFAULT_MODEL)).toEqual({ input: 2, output: 10, cachedInput: 0.1, cacheWrite: 2.5 });
  expect(listPrice("claude-sonnet-5-5")).toEqual(listPrice(DEFAULT_MODEL));
  expect(listPrice("claude-sonnet-5")).toEqual({ input: 2, output: 10, cachedInput: 0.2, cacheWrite: 2.5 });
});
