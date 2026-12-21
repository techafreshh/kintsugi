import { defineConfig } from "@playwright/test";

/**
 * Playwright config for the issue #112 vertical-slice E2E. It only runs
 * `e2e/**\/*.spec.ts` (Vitest's `*.test.ts` scenarios stay under `npm test`);
 * global setup starts the isolated Postgres/API/worker/web/fake stack and
 * writes the state file consumed by the spec.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  globalSetup: "./e2e/fixtures/global-setup.ts",
  outputDir: "./e2e/artifacts/test-results",
  timeout: 180_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    headless: true,
    viewport: { width: 1280, height: 720 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: {
      args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-default-apps",
        "--disable-sync",
        "--metrics-recording-only",
        "--no-first-run",
        "--disable-domain-reliability",
        "--disable-client-side-phishing-detection",
        "--safebrowsing-disable-auto-update",
      ],
    },
  },
});
