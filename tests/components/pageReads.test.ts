import { describe, expect, it } from "vitest";
import { pageReads } from "@/components/ui/usePageRequest";

// A window stand-in that counts the listeners each event type has, so a test can see when beforeunload is registered.
function page() {
  const target = new EventTarget();
  const listeners = new Map<string, number>();
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  const key = (type: string, options?: boolean | AddEventListenerOptions) =>
    type + ((typeof options === "boolean" ? options : options?.capture) ? ":capture" : "");
  const seen = new Set<string>();
  target.addEventListener = (type, listener, options) => {
    const id = key(type, options) + "/" + String(listener);
    if (!seen.has(id)) listeners.set(type, (listeners.get(type) ?? 0) + 1);
    seen.add(id);
    add(type, listener, options);
  };
  target.removeEventListener = (type, listener, options) => {
    const id = key(type, options) + "/" + String(listener);
    if (seen.delete(id)) listeners.set(type, (listeners.get(type) ?? 0) - 1);
    remove(type, listener, options);
  };
  const fire = (type: string, persisted?: boolean) =>
    target.dispatchEvent(Object.assign(new Event(type), persisted === undefined ? {} : { persisted }));
  return { target, fire, count: (type: string) => listeners.get(type) ?? 0 };
}

// Reads that stay in flight until the test settles them, one record per start.
function reads() {
  const started: { signal: AbortSignal; settle: () => void }[] = [];
  const start = (signal: AbortSignal) =>
    new Promise<void>((settle) => {
      started.push({ signal, settle });
      signal.addEventListener("abort", () => settle());
    });
  return { started, start };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("reads a page makes for itself, when the page is left", () => {
  it("cancels reads in flight as soon as a navigation away starts, before WebKit can stop them", async () => {
    const { target, fire, count } = page();
    const { started, start } = reads();
    const cleanup = pageReads(target, start);
    expect(started).toHaveLength(1);
    expect(count("beforeunload")).toBe(1);
    fire("beforeunload");
    expect(started[0].signal.aborted).toBe(true);
    expect(count("beforeunload")).toBe(0);
    // The navigation goes ahead: nothing restarts until the page comes back from the back/forward cache.
    fire("pagehide", false);
    fire("pointerdown");
    expect(started).toHaveLength(1);
    fire("pageshow", true);
    expect(started).toHaveLength(2);
    expect(started[1].signal.aborted).toBe(false);
    expect(count("beforeunload")).toBe(1);
    cleanup();
    expect(started[1].signal.aborted).toBe(true);
    for (const type of ["beforeunload", "pagehide", "pageshow", "pointerdown", "keydown", "wheel", "focus"])
      expect(count(type)).toBe(0);
  });

  it("listens for beforeunload only while reads are in flight", async () => {
    const { target, fire, count } = page();
    const { started, start } = reads();
    pageReads(target, start);
    started[0].settle();
    await settled();
    expect(count("beforeunload")).toBe(0);
    // A navigation after the reads finished cancels nothing and restarts nothing.
    fire("beforeunload");
    fire("keydown");
    expect(started).toHaveLength(1);
    expect(started[0].signal.aborted).toBe(false);
    // A failed read settles them as well.
    const failing = page();
    pageReads(failing.target, () => Promise.reject(Error("Could not load")));
    await settled();
    expect(failing.count("beforeunload")).toBe(0);
  });

  it("starts the reads again at the next interaction when the navigation is abandoned", async () => {
    for (const interaction of ["pointerdown", "keydown", "wheel", "focus"]) {
      const { target, fire, count } = page();
      const { started, start } = reads();
      pageReads(target, start);
      fire("beforeunload");
      expect(started[0].signal.aborted).toBe(true);
      await settled();
      // A download or an empty response leaves the page as it was: no pagehide.
      fire(interaction);
      expect(started).toHaveLength(2);
      expect(started[1].signal.aborted).toBe(false);
      expect(count("beforeunload")).toBe(1);
      fire("pointerdown");
      expect(started).toHaveLength(2);
      for (const type of ["pointerdown", "keydown", "wheel", "focus"]) expect(count(type)).toBe(0);
      // The restarted reads are cancelled the same way by the next navigation.
      fire("beforeunload");
      expect(started[1].signal.aborted).toBe(true);
    }
  });

  it("covers overlapping peers and later retries after the initial batch settles", async () => {
    const { target, fire, count } = page();
    const { start, started } = reads();
    let add!: () => void;
    const cleanup = pageReads(target, (signal, track) => {
      add = () => track(start(signal));
      return start(signal);
    });
    add();
    started[0].settle();
    await settled();
    expect(count("beforeunload")).toBe(1);
    started[1].settle();
    await settled();
    expect(count("beforeunload")).toBe(0);
    add();
    fire("beforeunload");
    expect(started[2].signal.aborted).toBe(true);
    fire("focus");
    await settled();
    expect(count("beforeunload")).toBe(1);
    cleanup();
  });

  it("cancels an explicit action without replaying it on focus or restoration", () => {
    const { target, fire } = page();
    const { start, started } = reads();
    const cleanup = pageReads(target, start, false);
    fire("beforeunload");
    expect(started[0].signal.aborted).toBe(true);
    fire("focus");
    fire("pagehide", true);
    fire("pageshow", true);
    expect(started).toHaveLength(1);
    cleanup();
    const retry = pageReads(target, start, false);
    expect(started[1].signal.aborted).toBe(false);
    retry();
  });

  it("keeps the back/forward cache restart for reads that continue outside the promise", () => {
    const { target, fire, count } = page();
    const signals: AbortSignal[] = [];
    pageReads(target, (signal) => void signals.push(signal));
    expect(count("beforeunload")).toBe(0);
    fire("pagehide", true);
    expect(signals[0].aborted).toBe(true);
    fire("pageshow", false);
    expect(signals).toHaveLength(1);
    fire("pageshow", true);
    expect(signals).toHaveLength(2);
    expect(signals[1].aborted).toBe(false);
  });
});
