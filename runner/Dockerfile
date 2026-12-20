# Standalone runner workspace image (issue #222): build from the runner/ context.
#   docker build -t kintsugi-runner:latest runner/
# Every COPY source below is relative to runner/ (this directory).
# Node 22.23.4 carries the October 2026 security fixes (Brotli RCE, TLS hostname bypasses).
FROM node:22.23.4 AS builder
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
RUN npm install --no-save typescript@~5.9.3 @types/node@^22.20.5 \
 && npm run build

FROM node:22.23.4-slim AS runner
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY assets ./assets
COPY --from=builder /app/dist ./dist
USER node
ENTRYPOINT ["node", "/app/dist/main.js"]
CMD ["serve"]
