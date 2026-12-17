/** Minimal Next.js config for the Kintsugi v2 web shell. */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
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
};

export default nextConfig;
