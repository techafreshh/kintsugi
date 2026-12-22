# Static web image (issue #116): build the Next.js static export, then serve
# it with the dependency-free `serve-export.mjs` host. Build from the
# repository root:
#   docker build -f apps/web/Dockerfile -t kintsugi-web .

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
RUN npm run build -w @kintsugi/shared && npm run build -w @kintsugi/web

FROM node:22.23.4-slim AS runtime
ENV NODE_ENV=production
ENV PORT=3000
WORKDIR /app
COPY --from=builder /app/apps/web/out apps/web/out
COPY --from=builder /app/apps/web/scripts apps/web/scripts
COPY --from=builder /app/apps/web/package.json apps/web/package.json
# serve-export.mjs imports the shared CSP/session/static-route contracts
# directly from source (Node 22 strips the type annotations natively).
COPY --from=builder /app/packages/shared/src packages/shared/src
COPY --from=builder /app/packages/shared/package.json packages/shared/package.json
USER node
EXPOSE 3000
CMD ["node", "apps/web/scripts/serve-export.mjs"]
