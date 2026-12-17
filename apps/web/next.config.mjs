/** Minimal Next.js config for the Kintsugi v2 web shell. */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // `next dev` otherwise writes AGENTS.md blocks into apps/web; this repo owns
  // its root AGENTS.md, so disable both generators to keep the tree clean.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
