import { describe, expect, it, vi } from "vitest";

vi.mock("../apps/server/src/security/redact.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../apps/server/src/security/redact.js")>();
  return {
    ...actual,
    redactJson: (value: unknown) => {
      if (
        Array.isArray(value) &&
        typeof value[0] === "object" &&
        value[0] !== null &&
        (value[0] as Record<string, unknown>).name === "guard_probe"
      ) {
        return null;
      }
      return actual.redactJson(value);
    },
  };
});

import { buildReplayReport } from "../apps/server/src/replay/index.js";

describe("replay report assertion redaction guard", () => {
  it("falls back to an empty assertion list when redaction yields a non-array", () => {
    let report: ReturnType<typeof buildReplayReport> | undefined;
    expect(() => {
      report = buildReplayReport({
        assertions: [{ name: "guard_probe", passed: true }],
      });
    }).not.toThrow();
    expect(report?.assertions).toEqual([]);
    expect(report?.failedAssertions).toEqual([]);
    expect(report?.failed_assertions).toEqual([]);
    expect(report?.outcome).toBe("passed");
  });

  it("keeps redacted assertions when redaction preserves the array", () => {
    const report = buildReplayReport({
      assertions: [
        {
          name: "timeout",
          passed: false,
          actual: "token=assertion-secret-value",
        },
      ],
    });
    expect(report.assertions).toHaveLength(1);
    expect(report.assertions[0]).toMatchObject({
      name: "timeout",
      passed: false,
    });
    expect(JSON.stringify(report)).not.toContain("assertion-secret-value");
    expect(report.failedAssertions).toEqual(["timeout"]);
    expect(report.outcome).toBe("failed");
  });
});
