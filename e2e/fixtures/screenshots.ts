/**
 * E2E screenshot helpers: exact desktop (1280x720) and mobile (390x844)
 * viewport captures under `e2e/artifacts/screenshots/`, horizontal-overflow
 * checks at mobile width, and artifact existence validation.
 */
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";

export const SCREENSHOT_FILES = {
  failureDetailDesktop: "failure-detail-desktop-1280x720.png",
  failureDetailMobile: "failure-detail-mobile-390x844.png",
  approvalsDesktop: "approvals-desktop-1280x720.png",
  approvalsMobile: "approvals-mobile-390x844.png",
  settingsDesktop: "settings-desktop-1280x720.png",
  settingsMobile: "settings-mobile-390x844.png",
} as const;

export type ScreenshotKey = keyof typeof SCREENSHOT_FILES;

export function screenshotPath(dir: string, key: ScreenshotKey): string {
  return join(dir, SCREENSHOT_FILES[key]);
}

export interface ViewportMetrics {
  scrollWidth: number;
  clientWidth: number;
  bodyScrollWidth: number;
}

export interface CaptureViewportOptions {
  path: string;
  width: number;
  height: number;
  assertNoHorizontalOverflow?: boolean;
}

export async function captureViewportScreenshot(
  page: Page,
  options: CaptureViewportOptions,
): Promise<ViewportMetrics> {
  await page.setViewportSize({ width: options.width, height: options.height });
  await page.evaluate(
    () =>
      new Promise<void>((resolveFrame) => {
        const scope = globalThis as unknown as {
          requestAnimationFrame?: (callback: () => void) => number;
        };
        if (typeof scope.requestAnimationFrame === "function") {
          scope.requestAnimationFrame(() => {
            scope.requestAnimationFrame?.(() => resolveFrame());
          });
          return;
        }
        setTimeout(resolveFrame, 0);
      }),
  );
  const metrics = await page.evaluate((): ViewportMetrics => {
    const doc = (
      globalThis as unknown as {
        document: {
          documentElement: { scrollWidth: number; clientWidth: number };
          body: { scrollWidth: number };
        };
      }
    ).document;
    return {
      scrollWidth: doc.documentElement.scrollWidth,
      clientWidth: doc.documentElement.clientWidth,
      bodyScrollWidth: doc.body.scrollWidth,
    };
  });
  if (
    options.assertNoHorizontalOverflow === true &&
    (metrics.scrollWidth > metrics.clientWidth ||
      metrics.bodyScrollWidth > metrics.clientWidth)
  ) {
    throw new Error(
      `Horizontal overflow at ${options.width}x${options.height}: ` +
        `document scrollWidth=${metrics.scrollWidth}, body scrollWidth=${metrics.bodyScrollWidth}, ` +
        `clientWidth=${metrics.clientWidth}`,
    );
  }
  mkdirSync(dirname(options.path), { recursive: true });
  await page.screenshot({
    path: options.path,
    fullPage: false,
    animations: "disabled",
  });
  return metrics;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

export function assertScreenshotArtifact(filePath: string): void {
  if (!existsSync(filePath)) {
    throw new Error(`Expected screenshot artifact was not written: ${filePath}`);
  }
  const stats = statSync(filePath);
  if (!stats.isFile() || stats.size === 0) {
    throw new Error(`Screenshot artifact is empty: ${filePath}`);
  }
  const header = readFileSync(filePath).subarray(0, PNG_SIGNATURE.length);
  if (
    header.length !== PNG_SIGNATURE.length ||
    !PNG_SIGNATURE.every((byte, index) => header[index] === byte)
  ) {
    throw new Error(`Screenshot artifact is not a PNG: ${filePath}`);
  }
}
