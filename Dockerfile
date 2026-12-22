# Kintsugi demo image (issue #22): one image, multiple commands.
#   docker build -t kintsugi:latest .
#   docker run kintsugi:latest kintsugi api       # receiver: v2 web shell at / + legacy /dashboard + webhook API
#   docker run kintsugi:latest kintsugi worker    # repair-loop poller
#   docker run kintsugi:latest mock-upstream      # chaos mock upstream
# The default command serves the API; docker-compose.yml overrides it per service.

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
RUN npm run build

FROM node:22.23.4-slim AS runner
ENV NODE_ENV=production
ENV PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/core/package.json packages/core/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY runner/package.json runner/
RUN npm ci --omit=dev --workspace @kintsugi/server --include-workspace-root
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/core/dist ./packages/core/dist
COPY --from=builder /app/runner/dist ./runner/dist
COPY --from=builder /app/apps/server/dist ./apps/server/dist
COPY apps/server/migrations ./apps/server/migrations
RUN chmod +x dist/src/cli.js dist/src/mockupstream/app.js \
 && ln -s /app/dist/src/cli.js /usr/local/bin/kintsugi \
 && ln -s /app/dist/src/mockupstream/app.js /usr/local/bin/kintsugi-mock-upstream \
 && ln -s /app/dist/src/mockupstream/app.js /usr/local/bin/mock-upstream
EXPOSE 8080
CMD ["kintsugi", "api"]
