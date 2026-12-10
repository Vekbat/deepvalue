import { NextResponse } from "next/server";

const tooLarge = (bytes: number, limitBytes: number): NextResponse =>
  NextResponse.json(
    { error: `The request is ${(bytes / 1024 / 1024).toFixed(1)} MB or more; the limit is ${(limitBytes / 1024 / 1024).toFixed(1)} MB.` },
    { status: 413 },
  );

/**
 * A request's body, read no further than the route takes: refused at once when its stated length is over the limit,
 * and counted as it streams when no length is stated, so a body is never buffered whole before its size is known.
 */
export async function readBody(request: Request, limitBytes: number): Promise<Uint8Array | NextResponse> {
  const header = request.headers.get("content-length");
  const stated = header === null ? Number.NaN : Number(header);
  if (Number.isFinite(stated) && stated > limitBytes) return tooLarge(stated, limitBytes);
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limitBytes) {
      await reader.cancel().catch(() => undefined);
      return tooLarge(total, limitBytes);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/** A body read within the limit, parsed as JSON; a refusal when it is over the limit; undefined when it is not JSON. */
export async function readJson(request: Request, limitBytes: number): Promise<{ body: unknown } | NextResponse | undefined> {
  const bytes = await readBody(request, limitBytes);
  if (bytes instanceof NextResponse) return bytes;
  try {
    return { body: JSON.parse(new TextDecoder("utf-8").decode(bytes)) as unknown };
  } catch {
    return undefined;
  }
}
