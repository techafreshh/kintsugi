import { describe, expect, it } from "vitest";
import { GET } from "../apps/web/app/healthz/route.js";

/**
 * Contract test for the web-origin readiness probe (issue #84): the Next.js
 * route handler answers 200 with body exactly `{"ok":true}` and touches no
 * external service — mirroring `test/server-health.test.ts`.
 */
describe("web GET /healthz", () => {
  it("returns 200 with body exactly {\"ok\":true} and JSON content type", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.text()).toBe('{"ok":true}');
  });
});
