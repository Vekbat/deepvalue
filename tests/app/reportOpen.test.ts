import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import saved from "@/ai/saved/report.json";
import { POST } from "@/app/api/report/open/route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/report/open", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

const reading = saved.reading;
const valid = { checked: reading.checked, report: reading.report, readAt: "2026-01-01T00:00:00.000Z", shares: 100_000_000 };

describe("POST /api/report/open", () => {
  it("opens the saved example reading", async () => {
    const response = await post(valid);
    expect(response.status).toBe(200);
  });

  it("does not echo a private model ID from an older reading into either copy", async () => {
    const response = await post({ ...valid, report: { ...reading.report, model: "private-model" } });
    const body = await response.json();
    expect(body.report.model).toBe("AI");
    expect(body.workspace.company.report.model).toBe("AI");
    expect(JSON.stringify(body)).not.toContain("private-model");
  });

  it("refuses a statement or line name that is not the app's own, and leaves every object untouched", async () => {
    const row = { ...reading.checked.rows[0]!, location: "page 1", values: [{ fiscalYear: 2025, value: 1, status: "verified" }] };
    for (const bad of [
      { ...row, statement: "__proto__", line: "polluted" },
      { ...row, statement: "constructor", line: "prototype" },
      { ...row, line: "__proto__" },
      { ...row, scale: "__proto__" },
    ]) {
      const response = await post({ ...valid, checked: { ...reading.checked, rows: [bad] } });
      expect(response.status).toBe(400);
    }
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses unknown fields and oversized arrays", async () => {
    expect((await post({ ...valid, extra: 1 })).status).toBe(400);
    const rows = Array.from({ length: 401 }, () => reading.checked.rows[0]);
    expect((await post({ ...valid, checked: { ...reading.checked, rows } })).status).toBe(400);
  });
});
