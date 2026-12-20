# Standalone runner image (issue #222): build from the runner/ context.
#   docker build -t kintsugi-runner:latest runner/
# Every COPY source below is relative to runner/ (this directory).
# Node 22.23.4 carries the October 2026 security fixes (Brotli RCE, TLS hostname bypasses).
# Issue #99: ships the runner binary plus the Docker CLI used to launch
# ephemeral n8n containers. No host container-runtime mount is declared;
# customers grant daemon access under their own deployment policy.
FROM node:22.23.4 AS builder
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY assets ./assets
RUN npm install --no-save typescript@~5.9.3 @types/node@^22.20.5 \
 && npm run build

FROM docker:27.5.1-cli AS docker-cli

FROM node:22.23.4-slim AS runner
ENV NODE_ENV=production
ENV KINTSUGI_RUNNER_PORT=8099
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY package.json ./
COPY assets ./assets
COPY --from=builder /app/dist ./dist
USER node
ENTRYPOINT ["node", "/app/dist/main.js"]
CMD ["serve"]
