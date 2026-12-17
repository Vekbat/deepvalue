// =============================================================================
// SEC EDGAR HTTP CLIENT
// Server-side only. Follows the SEC's fair-access rules: every request names a
// contact address, requests are spaced to stay under ten a second, and a 403
// or 429 is treated as "slow down", not retried at once.
//
// https://www.sec.gov/search-filings/edgar-application-programming-interfaces
// =============================================================================

import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { ProviderUnavailableError } from "../types";

export interface EdgarClientOptions {
  /** Contact address sent in the User-Agent header, as the SEC requires. */
  contactEmail: string;
  /** Where responses are cached on disk. Defaults to a folder in the system temp directory. */
  cacheDir?: string;
  /** Minimum gap between requests, in milliseconds. 125 ms is eight a second. */
  minIntervalMs?: number;
  /** Attempts per request before giving up. */
  maxAttempts?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Texts longer than this (characters) are served from the disk cache only. */
const MEMORY_TEXT_LIMIT = 1_000_000;

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const FETCH_TIMEOUT_MS = 20_000;

/** The SEC answered 404: the address has nothing, which is not the service failing. Still an unavailable-data error to callers that do not tell the two apart. */
export class EdgarNotFoundError extends ProviderUnavailableError {
  constructor(url: string) {
    super(`The SEC has no data at ${url}.`);
    this.name = "EdgarNotFoundError";
  }
}

/**
 * A document the SEC does not have (404), as null. Any other failure (an outage after its retries, a rate limit, a
 * response that is not the document asked for) is thrown: a filing that could not be read is never taken as absent.
 */
export async function unlessMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof EdgarNotFoundError) return null;
    throw error;
  }
}

export class EdgarClient {
  private readonly userAgent: string;
  private readonly cacheDir: string;
  private readonly minIntervalMs: number;
  private readonly maxAttempts: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly now: () => number;
  /** Requests run one after another through this chain, which is what spaces them. */
  private queue: Promise<unknown> = Promise.resolve();
  private lastRequestAt = 0;
  private readonly memory = new Map<string, { at: number; body: unknown }>();

  constructor(options: EdgarClientOptions) {
    const email = options.contactEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error("SEC_CONTACT_EMAIL must be an email address; the SEC requires one on every request.");
    }
    this.userAgent = `deepvalue ${email}`;
    this.cacheDir = options.cacheDir ?? join(tmpdir(), "deepvalue-edgar-cache");
    this.minIntervalMs = options.minIntervalMs ?? 125;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.now = options.now ?? Date.now;
  }

  /**
   * Fetches a JSON document, serving it from cache when a copy newer than
   * `maxAgeMs` exists.
   */
  async getJson<T>(url: string, maxAgeMs: number): Promise<T> {
    return this.shared(url, maxAgeMs, "application/json", (response) => response.json() as Promise<T>);
  }

  /** Fetches a text document (a filing's index or header page), through the same spacing and cache. */
  async getText(url: string, maxAgeMs: number): Promise<string> {
    return this.shared(url, maxAgeMs, "text/html, text/plain", (response) => response.text());
  }

  /** Reads in progress, by URL: a second read of a document already being fetched waits for that fetch. */
  private readonly inFlight = new Map<string, Promise<unknown>>();

  private shared<T>(url: string, maxAgeMs: number, accept: string, parse: (response: Response) => Promise<T>): Promise<T> {
    const key = `${accept}\n${maxAgeMs}\n${url}`;
    const pending = this.inFlight.get(key);
    if (pending) return pending as Promise<T>;
    const work = (async () => {
      const cached = await this.readCache<T>(url, maxAgeMs);
      if (cached !== undefined) return cached;
      const run = this.queue.then(() => this.fetchWithRetry<T>(url, accept, parse));
      // Keep the chain alive after a failure so later requests still run.
      this.queue = run.catch(() => undefined);
      const body = await run;
      await this.writeCache(url, body);
      return body;
    })();
    this.inFlight.set(key, work);
    void work.then(
      () => this.inFlight.delete(key),
      () => this.inFlight.delete(key),
    );
    return work;
  }

  private async fetchWithRetry<T>(url: string, accept: string, parse: (response: Response) => Promise<T>): Promise<T> {
    let lastStatus = 0;

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      const wait = this.lastRequestAt + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastRequestAt = this.now();

      let response: Response;
      try {
        response = await this.fetchImpl(url, {
          headers: { "User-Agent": this.userAgent, Accept: accept },
          // A request the SEC never answers is given up and retried, not left holding the page.
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          redirect: "error",
        });
      } catch {
        if (attempt === this.maxAttempts) {
          throw new ProviderUnavailableError("The SEC's data service could not be reached. Check the connection and try again.");
        }
        await this.sleep(500 * 2 ** (attempt - 1));
        continue;
      }

      if (response.ok) {
        if (Number(response.headers.get("content-length")) > 128 * 1024 * 1024) {
          await response.body?.cancel();
          throw new ProviderUnavailableError("SEC response exceeds the allowed size.");
        }
        return await parse(response);
      }
      lastStatus = response.status;

      if (response.status === 404) {
        throw new EdgarNotFoundError(url);
      }

      const retryable = response.status === 403 || response.status === 429 || response.status >= 500;
      if (!retryable || attempt === this.maxAttempts) break;

      // Honour Retry-After when the SEC sends one; otherwise back off 1s, 2s, 4s.
      const retryAfter = response.headers.get("retry-after") ?? "";
      const waitMs = /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - this.now();
      if (waitMs > 30_000) throw new ProviderUnavailableError("SEC requested a later retry. Hold this collection.", true);
      await this.sleep(waitMs > 0 ? waitMs : 1000 * 2 ** (attempt - 1));
    }

    const rateLimited = lastStatus === 403 || lastStatus === 429;
    throw new ProviderUnavailableError(
      rateLimited
        ? "The SEC is limiting requests from this address. Wait a minute and try again."
        : `The SEC's data service returned an error (HTTP ${lastStatus}). Try again shortly.`,
      rateLimited,
    );
  }

  // ── Cache ─────────────────────────────────────────────────────────────────

  private cachePath(url: string): string {
    return join(this.cacheDir, `${createHash("sha256").update(url).digest("hex").slice(0, 32)}.json`);
  }

  private async readCache<T>(url: string, maxAgeMs: number): Promise<T | undefined> {
    const inMemory = this.memory.get(url);
    if (inMemory && this.now() - inMemory.at <= maxAgeMs) return inMemory.body as T;

    try {
      const path = this.cachePath(url);
      const info = await stat(path);
      if (this.now() - info.mtimeMs > maxAgeMs) return undefined;
      const body = JSON.parse(await readFile(path, "utf8")) as T;
      this.remember(url, info.mtimeMs, body);
      return body;
    } catch {
      return undefined;
    }
  }

  /** Kept in memory too, unless a large text (a filing's instance): a run reading hundreds of filings would hold them all. */
  private remember(url: string, at: number, body: unknown): void {
    if (typeof body === "string" && body.length > MEMORY_TEXT_LIMIT) return;
    this.memory.set(url, { at, body });
  }

  private async writeCache(url: string, body: unknown): Promise<void> {
    this.remember(url, this.now(), body);
    try {
      await mkdir(this.cacheDir, { recursive: true });
      const path = this.cachePath(url);
      // Write to a temporary name first so a reader never sees half a file.
      // Unique per write: two requests in one process saving the same file do not share a temporary file.
      const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, JSON.stringify(body));
      await rename(temporary, path);
    } catch {
      // A read-only disk only costs the cache; the request itself succeeded.
    }
  }
}

/** Mutable SEC responses must have been retrieved during this collection. The application keeps
 * its usual TTLs and immutable filing documents may still come from the shared document cache. */
export class RefreshEdgarClient extends EdgarClient {
  private readonly started = Date.now();

  override getJson<T>(url: string, maxAgeMs: number): Promise<T> {
    const age = url.includes("/Archives/") ? maxAgeMs : Math.min(maxAgeMs, Date.now() - this.started);
    return super.getJson<T>(url, age);
  }
}
