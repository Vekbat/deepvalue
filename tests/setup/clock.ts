// Runs the suite at another time of day or year: TEST_NOW=2027-01-15T12:00:00Z npm test. Only the clock is faked (it
// starts at TEST_NOW and runs on); timers are real. Unset, nothing changes. Child processes keep the real clock unless
// a test gives them one (tests/helpers/fixedClock.mjs).
import { vi } from "vitest";

const at = process.env.TEST_NOW;
if (at) {
  const now = Date.parse(at);
  if (!Number.isFinite(now)) throw new Error(`TEST_NOW is not a date: ${at}`);
  vi.useFakeTimers({ now, toFake: ["Date"], shouldAdvanceTime: true });
}
