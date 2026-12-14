// Each harness owns only the processes it started. The outer synchronous
// rehearsal can be terminated without forwarding a signal to this harness.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";

export function rehearsalChildren(timeoutMs) {
  const owner = Number(process.env.DEEP_REHEARSAL_PARENT ?? process.ppid);
  const children = new Set();
  let closing = false;
  function active() {
    assert(!closing && owner > 1 && process.ppid === owner, "Rehearsal owner is no longer active");
  }
  function start(args, options) {
    active();
    const child = spawn(process.execPath, args, options);
    children.add(child);
    child.once("close", () => children.delete(child));
    return child;
  }
  function terminate(signal) {
    for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill(signal);
  }
  function close() {
    if (closing) return;
    closing = true;
    clearTimeout(deadline);
    clearInterval(watch);
    terminate("SIGTERM");
    setTimeout(() => terminate("SIGKILL"), 5000).unref();
  }
  function cancel() {
    process.exitCode = 1;
    close();
    // Bound a stalled verifier or hung socket after allowing child cleanup.
    setTimeout(() => process.exit(1), 6000).unref();
  }
  process.once("exit", () => terminate("SIGKILL"));
  process.once("SIGTERM", cancel);
  process.once("SIGINT", cancel);
  const deadline = setTimeout(cancel, timeoutMs);
  const watch = setInterval(() => { if (owner !== process.ppid) cancel(); }, 250);
  return { start, close, active, running: child => children.has(child) };
}
