/**
 * Development-only CSP: Next's dev runtime injects inline/eval scripts and
 * styles. Production relies on the static export hosted by the receiver or
 * serve-export.mjs, so no `headers()` export is present in production builds.
 */
const DEV_CONTENT_SECURITY_POLICY =
  "default-src 'self'; " +
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
  "style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; " +
  "font-src 'self'; " +
  "connect-src 'self' ws: wss:; " +
  "media-src 'none'; " +
  "object-src 'none'; " +
  "base-uri 'self'; " +
  "form-action 'self'; " +
  "frame-ancestors 'none'";

/** Minimal Next.js config for the Kintsugi v2 web shell. */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Static export: the legacy receiver hosts apps/web/out (copied to
  // dist/public by the root postbuild) at `/`, and serve-export.mjs serves
  // the same directory for `npm run start:web`.
  output: "export",
  trailingSlash: true,
  // Keep `/healthz` a direct 200 on the dev/preview server instead of a 308 to
  // `/healthz/`; trailingSlash still controls the exported filenames above.
  skipTrailingSlashRedirect: true,
  // `next dev` otherwise writes AGENTS.md blocks into apps/web; this repo owns
  // its root AGENTS.md, so disable both generators to keep the tree clean.
  agentRules: false,
  // Next 16 blocks dev asset requests whose Origin is not the started hostname
  // (`0.0.0.0` under `-H 0.0.0.0`); allow loopback and container/private hosts
  // so browsers screenshotting 127.0.0.1 or the container IP get CSS/JS.
  allowedDevOrigins: ["127.0.0.1", "0.0.0.0", "**.localhost", "*.*.*.*"],
  experimental: {
    agentUpgrade: false,
  },
  ...(process.env.NODE_ENV === "development"
    ? {
        async headers() {
          return [
            {
              source: "/:path*",
              headers: [{ key: "Content-Security-Policy", value: DEV_CONTENT_SECURITY_POLICY }],
            },
          ];
        },
      }
    : {}),
};

export default nextConfig;
