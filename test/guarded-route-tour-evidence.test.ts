/**
 * Guarded-route visual-evidence contract (issue #487): the tour evidence
 * manifest and gallery list every `GUARDED_ROUTE_TOUR` route in order with
 * desktop/mobile captures and the login baseline, reject incomplete or
 * misleading tours, and are wired into the Playwright guarded-route spec.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { GUARDED_ROUTE_TOUR } from "@kintsugi/shared";
import {
  DESKTOP_VIEWPORT,
  GUARDED_ROUTE_EVIDENCE_GALLERY,
  GUARDED_ROUTE_EVIDENCE_MANIFEST,
  LOGIN_BASELINE_DESKTOP,
  LOGIN_BASELINE_MOBILE,
  MOBILE_VIEWPORT,
  buildGuardedRouteTourEvidence,
  guardedRouteScreenshotName,
  writeGuardedRouteTourEvidence,
  type GuardedRouteTourEvidence,
  type GuardedRouteTourResult,
} from "../e2e/fixtures/route-evidence.js";

const EXPECTED_PATHS = [
  "/app",
  "/failures",
  "/app/failures",
  "/app/failures/unknown",
  "/app/approvals",
  "/instances",
  "/app/instances",
  "/audit",
  "/app/audit",
  "/reports",
  "/app/reports",
  "/settings",
];

const EXPECTED_LABELS = [
  "Overview",
  "Failures",
  "Failures",
  "Failure detail",
  "Approvals",
  "Instances",
  "Instances",
  "Audit",
  "Audit",
  "Reports",
  "Reports",
  "Settings",
];

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
]);

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kintsugi-route-evidence-"));
  tempDirs.push(dir);
  return dir;
}

function writePng(dir: string, filename: string, payload = ""): string {
  const path = join(dir, filename);
  writeFileSync(path, Buffer.concat([PNG_BYTES, Buffer.from(payload)]));
  return path;
}

function makeTour(dir: string): GuardedRouteTourResult {
  return {
    loginBaseline: {
      desktop: writePng(dir, LOGIN_BASELINE_DESKTOP, "login-desktop"),
      mobile: writePng(dir, LOGIN_BASELINE_MOBILE, "login-mobile"),
    },
    routes: GUARDED_ROUTE_TOUR.map((entry) => ({
      path: entry.path,
      label: entry.label,
      desktop: writePng(
        dir,
        guardedRouteScreenshotName(entry.path, "desktop-1280x720"),
        `${entry.path}-desktop`,
      ),
      mobile: writePng(
        dir,
        guardedRouteScreenshotName(entry.path, "mobile-390x844"),
        `${entry.path}-mobile`,
      ),
    })),
  };
}

describe("guarded-route visual evidence manifest", () => {
  it("lists all 12 guarded routes in manifest order with desktop and mobile captures", () => {
    const dir = makeTempDir();
    const evidence = buildGuardedRouteTourEvidence(makeTour(dir));

    expect(evidence.version).toBe(1);
    expect(evidence.source).toBe("GUARDED_ROUTE_TOUR");
    expect(evidence.routeCount).toBe(12);
    expect(evidence.routes.map((route) => route.path)).toEqual(EXPECTED_PATHS);
    expect(evidence.routes.map((route) => route.label)).toEqual(EXPECTED_LABELS);
    expect(evidence.routes.map((route) => route.path)).toContain("/instances");
    expect(evidence.routes.map((route) => route.path)).toContain("/app/instances");
    expect(evidence.routes.map((route) => route.path)).toContain("/audit");
    expect(evidence.routes.map((route) => route.path)).toContain("/app/audit");
    expect(evidence.routes.map((route) => route.path)).toContain("/reports");
    expect(evidence.routes.map((route) => route.path)).toContain("/app/reports");
    expect(evidence.routes.map((route) => route.path)).toContain("/settings");

    expect(evidence.loginBaseline).toEqual({
      desktop: {
        filename: LOGIN_BASELINE_DESKTOP,
        width: DESKTOP_VIEWPORT.width,
        height: DESKTOP_VIEWPORT.height,
      },
      mobile: {
        filename: LOGIN_BASELINE_MOBILE,
        width: MOBILE_VIEWPORT.width,
        height: MOBILE_VIEWPORT.height,
      },
    });
    expect(DESKTOP_VIEWPORT).toEqual({ width: 1280, height: 720 });
    expect(MOBILE_VIEWPORT).toEqual({ width: 390, height: 844 });
    for (const route of evidence.routes) {
      expect(route.desktop).toEqual({
        filename: guardedRouteScreenshotName(route.path, "desktop-1280x720"),
        width: 1280,
        height: 720,
      });
      expect(route.mobile).toEqual({
        filename: guardedRouteScreenshotName(route.path, "mobile-390x844"),
        width: 390,
        height: 844,
      });
    }
  });

  it("writes a parseable manifest and gallery referencing all 26 screenshots", () => {
    const dir = makeTempDir();
    const written = writeGuardedRouteTourEvidence(makeTour(dir), dir);

    expect(written.manifestPath).toBe(
      join(dir, GUARDED_ROUTE_EVIDENCE_MANIFEST),
    );
    expect(written.galleryPath).toBe(join(dir, GUARDED_ROUTE_EVIDENCE_GALLERY));

    const manifest = JSON.parse(
      readFileSync(written.manifestPath, "utf8"),
    ) as GuardedRouteTourEvidence;
    expect(manifest).toEqual(written.evidence);
    expect(manifest.routeCount).toBe(12);

    const gallery = readFileSync(written.galleryPath, "utf8");
    const filenames = new Set<string>();
    for (const shot of [
      manifest.loginBaseline.desktop,
      manifest.loginBaseline.mobile,
    ]) {
      expect(gallery).toContain(`src="${shot.filename}"`);
      filenames.add(shot.filename);
    }
    for (const route of manifest.routes) {
      expect(gallery).toContain(route.path);
      expect(gallery).toContain(route.label);
      for (const shot of [route.desktop, route.mobile]) {
        expect(gallery).toContain(`src="${shot.filename}"`);
        filenames.add(shot.filename);
      }
    }
    expect(filenames.size).toBe(26);
  });
});

describe("guarded-route visual evidence rejection guards", () => {
  it("rejects omitted routes with the missing path", () => {
    for (const omitted of ["/instances", "/app/audit", "/settings"]) {
      const dir = makeTempDir();
      const tour = makeTour(dir);
      tour.routes = tour.routes.filter((route) => route.path !== omitted);
      expect(() => buildGuardedRouteTourEvidence(tour), omitted).toThrow(
        omitted,
      );
    }
  });

  it("rejects extra, duplicated, and reordered routes", () => {
    const extraDir = makeTempDir();
    const extraTour = makeTour(extraDir);
    extraTour.routes.push({
      path: "/extra",
      label: "Extra",
      desktop: writePng(
        extraDir,
        guardedRouteScreenshotName("/extra", "desktop-1280x720"),
      ),
      mobile: writePng(
        extraDir,
        guardedRouteScreenshotName("/extra", "mobile-390x844"),
      ),
    });
    expect(() => buildGuardedRouteTourEvidence(extraTour)).toThrow("/extra");

    const duplicateDir = makeTempDir();
    const duplicateTour = makeTour(duplicateDir);
    duplicateTour.routes.push({ ...duplicateTour.routes[0] });
    expect(() => buildGuardedRouteTourEvidence(duplicateTour)).toThrow("/app");

    const unorderedDir = makeTempDir();
    const unorderedTour = makeTour(unorderedDir);
    const [firstRoute, secondRoute] = unorderedTour.routes;
    unorderedTour.routes[0] = secondRoute;
    unorderedTour.routes[1] = firstRoute;
    expect(() => buildGuardedRouteTourEvidence(unorderedTour)).toThrow(
      "order mismatch",
    );
  });

  it("rejects a mislabeled route with the offending path", () => {
    const dir = makeTempDir();
    const tour = makeTour(dir);
    const target = tour.routes.find(
      (route) => route.path === "/app/instances",
    );
    if (target === undefined) throw new Error("fixture missing /app/instances");
    target.label = "Instance detail";
    expect(() => buildGuardedRouteTourEvidence(tour)).toThrow("/app/instances");
  });

  it("rejects missing and non-PNG screenshots with the offending path", () => {
    const missingDir = makeTempDir();
    const missingTour = makeTour(missingDir);
    const missingPath = join(
      missingDir,
      guardedRouteScreenshotName("/reports", "desktop-1280x720"),
    );
    rmSync(missingPath);
    expect(() => buildGuardedRouteTourEvidence(missingTour)).toThrow(
      missingPath,
    );

    const baselineDir = makeTempDir();
    const baselineTour = makeTour(baselineDir);
    const missingBaseline = join(baselineDir, LOGIN_BASELINE_MOBILE);
    rmSync(missingBaseline);
    expect(() => buildGuardedRouteTourEvidence(baselineTour)).toThrow(
      missingBaseline,
    );

    const invalidDir = makeTempDir();
    const invalidTour = makeTour(invalidDir);
    const notPng = join(
      invalidDir,
      guardedRouteScreenshotName("/settings", "mobile-390x844"),
    );
    writeFileSync(notPng, "not a png");
    expect(() => buildGuardedRouteTourEvidence(invalidTour)).toThrow(
      "not a PNG",
    );
    expect(() => buildGuardedRouteTourEvidence(invalidTour)).toThrow(notPng);
  });
});

describe("guarded-route visual evidence wiring", () => {
  it("writes and re-reads the evidence bundle in the Playwright spec", () => {
    const spec = readFileSync("e2e/guarded-routes-tour.spec.ts", "utf8");
    expect(spec).toContain("./fixtures/route-evidence.js");
    expect(spec).toContain(
      "writeGuardedRouteTourEvidence(tour, state.screenshotDir)",
    );
    expect(spec).toContain("GUARDED_ROUTE_TOUR.map((entry) => entry.path)");
    expect(spec).toContain("GUARDED_ROUTE_TOUR.map((entry) => entry.label)");
    expect(spec).toContain(
      "expect(tour.routes.map((route) => route.path)).toEqual(expectedPaths)",
    );
    expect(spec).toContain(
      "expect(tour.routes.map((route) => route.label)).toEqual(expectedLabels)",
    );
    expect(spec).toContain(
      "expect(manifest.routes.map((route) => route.path)).toEqual(expectedPaths)",
    );
    expect(spec).toContain(
      "expect(manifest.routes.map((route) => route.label)).toEqual(expectedLabels)",
    );
    expect(spec).toContain('readFileSync(evidence.manifestPath, "utf8")');
    expect(spec).toContain('readFileSync(evidence.galleryPath, "utf8")');
  });

  it("delegates naming, viewports, and result types to the evidence module", () => {
    const tour = readFileSync("e2e/fixtures/route-tour.ts", "utf8");
    expect(tour).toContain('from "./route-evidence.js"');
    expect(tour).toContain("guardedRouteScreenshotName");
    expect(tour).toContain("DESKTOP_VIEWPORT");
    expect(tour).toContain("MOBILE_VIEWPORT");
    expect(tour).toContain("export type {");
    expect(tour).not.toContain("function routeSlug");
    expect(tour).not.toContain("function screenshotName");
    expect(tour).not.toContain("const DESKTOP =");
    expect(tour).not.toContain("const LOGIN_BASELINE_DESKTOP =");
  });
});
