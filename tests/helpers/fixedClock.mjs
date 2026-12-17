// A clock for a child process a test starts (node --import this-file): it reads FAKE_NOW and runs on from there, so a
// script that reads the time sees the test's instant, whatever the real date is. Without FAKE_NOW nothing changes.
const base = Date.parse(process.env.FAKE_NOW ?? "");
if (Number.isFinite(base)) {
  const RealDate = Date;
  const start = RealDate.now();
  const now = () => base + (RealDate.now() - start);
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      if (args.length) super(...args);
      else super(now());
    }
    static now() {
      return now();
    }
  };
}
