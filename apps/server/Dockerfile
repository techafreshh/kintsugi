# Server images (issue #116): one shared multi-stage build with `api` and
# `worker` targets differing only by their default command. Build from the
# repository root:
#   docker build -f apps/server/Dockerfile --target api -t kintsugi-api .
#   docker build -f apps/server/Dockerfile --target worker -t kintsugi-worker .

# Node 22.23.4 carries the October 2026 security fixes (Brotli RCE, TLS hostname bypasses).
FROM node:22.23.4 AS builder
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY runner/package.json runner/
RUN npm ci
COPY . .
RUN npm run build -w @kintsugi/shared \
 && npm run build -w @kintsugi/core \
 && npm run build -w @kintsugi/runner \
 && npm run build -w @kintsugi/server

FROM node:22.23.4-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY runner/package.json runner/
RUN npm ci --omit=dev --workspace @kintsugi/server
COPY --from=builder /app/packages/shared/dist packages/shared/dist
COPY --from=builder /app/packages/core/dist packages/core/dist
COPY --from=builder /app/runner/dist runner/dist
COPY --from=builder /app/apps/server/dist apps/server/dist
COPY apps/server/migrations apps/server/migrations
RUN mkdir -p /data/artifacts && chown -R node:node /data/artifacts
USER node

FROM runtime AS api
EXPOSE 8080
CMD ["node", "apps/server/dist/main.js"]

FROM runtime AS worker
CMD ["node", "apps/server/dist/worker/main.js"]
