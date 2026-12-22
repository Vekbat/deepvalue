import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    // Full-universe suites each load all issuers. Bound simultaneous copies so
    // cold checkouts finish inside the existing per-test time limits.
    maxWorkers: 3,
    // Vitest's 5 s default failed correct tests that walk all issuers whenever a
    // runner was slow, which holds a release. No test here measures speed by it.
    testTimeout: 30_000,
    include: ["tests/**/*.test.ts"],
    // TEST_NOW=<ISO time> runs the suite at that time (tests/setup/clock.ts); unset, the real clock.
    setupFiles: ["tests/setup/clock.ts"],
  },
});
