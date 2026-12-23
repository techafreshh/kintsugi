/**
 * Guarded-route visual-evidence bundle (issue #487): owns the tour viewport
 * and baseline constants, screenshot naming, the `GuardedRouteTourResult`
 * contract, and deterministic manifest/gallery serialization proving every
 * `GUARDED_ROUTE_TOUR` route has desktop and mobile captures.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { GUARDED_ROUTE_TOUR } from "@kintsugi/shared";
import { assertScreenshotArtifact } from "./screenshots.js";

export const DESKTOP_VIEWPORT = { width: 1280, height: 720 } as const;
export const MOBILE_VIEWPORT = { width: 390, height: 844 } as const;
export const LOGIN_BASELINE_DESKTOP = "login-baseline-desktop-1280x720.png";
export const LOGIN_BASELINE_MOBILE = "login-baseline-mobile-390x844.png";
export const GUARDED_ROUTE_EVIDENCE_MANIFEST = "guarded-route-tour.json";
export const GUARDED_ROUTE_EVIDENCE_GALLERY = "guarded-route-tour.html";

export interface GuardedRouteCapture {
  path: string;
  label: string;
  desktop: string;
  mobile: string;
}

export interface GuardedRouteTourResult {
  loginBaseline: { desktop: string; mobile: string };
  routes: GuardedRouteCapture[];
}

export interface ScreenshotDescriptor {
  filename: string;
  width: number;
  height: number;
}

export interface GuardedRouteEvidenceRoute {
  path: string;
  label: string;
  desktop: ScreenshotDescriptor;
  mobile: ScreenshotDescriptor;
}

export interface GuardedRouteTourEvidence {
  version: 1;
  source: "GUARDED_ROUTE_TOUR";
  routeCount: number;
  loginBaseline: {
    desktop: ScreenshotDescriptor;
    mobile: ScreenshotDescriptor;
  };
  routes: GuardedRouteEvidenceRoute[];
}

export interface GuardedRouteTourEvidenceWrite {
  manifestPath: string;
  galleryPath: string;
  evidence: GuardedRouteTourEvidence;
}

export function routeSlug(path: string): string {
  return (
    path
      .replace(/^\/+/, "")
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "") || "root"
  );
}

export function guardedRouteScreenshotName(
  path: string,
  suffix: string,
): string {
  return `guarded-${routeSlug(path)}-${suffix}.png`;
}

function assertCompleteTour(routes: readonly GuardedRouteCapture[]): void {
  if (!Array.isArray(routes)) {
    throw new Error("Guarded-route tour evidence requires a routes array");
  }
  const byPath = new Map<string, GuardedRouteCapture>();
  for (const route of routes) {
    if (byPath.has(route.path)) {
      throw new Error(
        `Duplicate guarded route in tour evidence: ${route.path}`,
      );
    }
    byPath.set(route.path, route);
  }
  for (const route of routes) {
    const expected = GUARDED_ROUTE_TOUR.find(
      (entry) => entry.path === route.path,
    );
    if (expected === undefined) {
      throw new Error(
        `Unexpected guarded route in tour evidence: ${route.path}`,
      );
    }
    if (route.label !== expected.label) {
      throw new Error(
        `Guarded route label mismatch for ${route.path}: expected "${expected.label}", got "${route.label}"`,
      );
    }
  }
  for (const entry of GUARDED_ROUTE_TOUR) {
    if (!byPath.has(entry.path)) {
      throw new Error(
        `Missing guarded route in tour evidence: ${entry.path}`,
      );
    }
  }
  for (const [index, entry] of GUARDED_ROUTE_TOUR.entries()) {
    const actual = routes[index]?.path;
    if (actual !== entry.path) {
      throw new Error(
        `Guarded route order mismatch at index ${index}: expected ${entry.path}, got ${actual ?? "nothing"}`,
      );
    }
  }
}

function screenshotDescriptor(
  filePath: string,
  viewport: { readonly width: number; readonly height: number },
): ScreenshotDescriptor {
  assertScreenshotArtifact(filePath);
  return {
    filename: basename(filePath),
    width: viewport.width,
    height: viewport.height,
  };
}

/** Validate a tour result against `GUARDED_ROUTE_TOUR` and its PNG captures. */
export function buildGuardedRouteTourEvidence(
  tour: GuardedRouteTourResult,
): GuardedRouteTourEvidence {
  assertCompleteTour(tour.routes);
  return {
    version: 1,
    source: "GUARDED_ROUTE_TOUR",
    routeCount: tour.routes.length,
    loginBaseline: {
      desktop: screenshotDescriptor(
        tour.loginBaseline.desktop,
        DESKTOP_VIEWPORT,
      ),
      mobile: screenshotDescriptor(tour.loginBaseline.mobile, MOBILE_VIEWPORT),
    },
    routes: tour.routes.map((route) => ({
      path: route.path,
      label: route.label,
      desktop: screenshotDescriptor(route.desktop, DESKTOP_VIEWPORT),
      mobile: screenshotDescriptor(route.mobile, MOBILE_VIEWPORT),
    })),
  };
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

function renderCapture(
  shot: ScreenshotDescriptor,
  alt: string,
): string {
  return `<figure><figcaption>${escapeHtml(alt)} (${shot.width}x${shot.height})</figcaption><img src="${escapeHtml(shot.filename)}" alt="${escapeHtml(alt)}" width="${shot.width}" height="${shot.height}" loading="lazy"></figure>`;
}

/** Render a self-contained gallery with relative links to every capture. */
export function renderGuardedRouteTourGallery(
  evidence: GuardedRouteTourEvidence,
): string {
  const baseline = [
    renderCapture(
      evidence.loginBaseline.desktop,
      "Login baseline desktop",
    ),
    renderCapture(evidence.loginBaseline.mobile, "Login baseline mobile"),
  ].join("\n");
  const cards = evidence.routes
    .map((route) => {
      const desktop = renderCapture(
        route.desktop,
        `${route.label} ${route.path} desktop`,
      );
      const mobile = renderCapture(
        route.mobile,
        `${route.label} ${route.path} mobile`,
      );
      return `<article class="route">
<h2>${escapeHtml(route.label)}</h2>
<p><code>${escapeHtml(route.path)}</code></p>
<div class="captures">${desktop}${mobile}</div>
</article>`;
    })
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Guarded-route preview tour (${evidence.routeCount} routes)</title>
<style>
body{font-family:system-ui,sans-serif;margin:2rem;background:#fafafa;color:#111}
header{margin-bottom:2rem}
.route{margin:0 0 2rem;padding:1rem;border:1px solid #ddd;background:#fff;border-radius:8px}
.captures{display:flex;flex-wrap:wrap;gap:1rem;align-items:flex-start}
figure{margin:0}
img{max-width:100%;height:auto;border:1px solid #ccc}
</style>
</head>
<body>
<header>
<h1>Guarded-route preview tour</h1>
<p>${evidence.routeCount} routes from <code>${evidence.source}</code>; desktop ${DESKTOP_VIEWPORT.width}x${DESKTOP_VIEWPORT.height}, mobile ${MOBILE_VIEWPORT.width}x${MOBILE_VIEWPORT.height}.</p>
</header>
<section aria-label="Login baseline">
<h2>Login baseline</h2>
<div class="captures">${baseline}</div>
</section>
<main>
${cards}
</main>
</body>
</html>
`;
}

/** Write the manifest and gallery beside the tour screenshots. */
export function writeGuardedRouteTourEvidence(
  tour: GuardedRouteTourResult,
  outputDir: string,
): GuardedRouteTourEvidenceWrite {
  const evidence = buildGuardedRouteTourEvidence(tour);
  mkdirSync(outputDir, { recursive: true });
  const manifestPath = join(outputDir, GUARDED_ROUTE_EVIDENCE_MANIFEST);
  const galleryPath = join(outputDir, GUARDED_ROUTE_EVIDENCE_GALLERY);
  writeFileSync(manifestPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  writeFileSync(galleryPath, renderGuardedRouteTourGallery(evidence), "utf8");
  return { manifestPath, galleryPath, evidence };
}
