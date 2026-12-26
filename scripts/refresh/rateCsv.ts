import { bounded, Refused, Transient } from "./sources";

const budget = 90_000;
const hosts = new Set(["www.bankofengland.co.uk", "data-api.ecb.europa.eu", "www.mof.go.jp", "www.rba.gov.au",
  "www.snb.ch", "www150.statcan.gc.ca"]);

// Keep response guards identical across official CSV publishers. Each adapter
// pins the endpoint, currency, acceptable representations and decoding.
export async function rateCsv(url: string, currency: string, maxBytes: number, media: string[], get: typeof fetch) {
  const target = new URL(url);
  if (target.protocol !== "https:" || !hosts.has(target.hostname) || target.port || target.username || target.password)
    throw Error("Unexpected rate endpoint");
  return bounded(async signal => {
    const response = await get(url, {
      signal, redirect: "error", credentials: "omit", cache: "no-store",
      headers: { "User-Agent": "DeepValue/1.0 (public rate diagnostic)", Accept: media.join(", ") },
    }).catch((cause: unknown) => {
      const error = cause as { code?: string; cause?: { code?: string } };
      if (["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH",
        "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET"]
        .includes(error?.cause?.code ?? error?.code ?? "")) throw new Transient(currency + " connection");
      throw Error(currency + " request failed");
    });
    return readCsv(response, url, currency, maxBytes, media);
  }, budget);
}

async function readCsv(response: Response, url: string, currency: string, maxBytes: number, media: string[]) {
  const size = response.headers.get("content-length");
  const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.redirected || (response.url && response.url !== url) || response.status !== 200 || !response.body ||
      (!mime || !media.includes(mime)) ||
      (size !== null && (!/^\d+$/.test(size) || Number(size) > maxBytes))) {
    await response.body?.cancel().catch(() => {});
    if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
      const after = response.headers.get("retry-after") ?? "0";
      const delay = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now();
      throw new Transient(currency + " HTTP " + response.status, Number.isFinite(delay) ? delay : budget);
    }
    if ([401, 403].includes(response.status)) throw new Refused(currency + " refused request");
    throw Error(currency + " invalid response");
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => { throw new Transient(currency + " interrupted CSV"); });
    if (done) return bytes.subarray(0, offset);
    if (offset + value.length > maxBytes) {
      await reader.cancel().catch(() => {});
      throw Error(currency + " CSV size");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
}
