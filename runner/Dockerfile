# Standalone customer-side Kintsugi runner (issue #99): ships the runner
# binary plus the Docker CLI used to launch ephemeral n8n containers. No
# host container-runtime mount is declared; customers grant daemon access
# under their own deployment policy.

FROM node:22.23.4 AS builder
WORKDIR /app
COPY runner/package.json runner/tsconfig.json ./
COPY runner/src ./src
COPY runner/scripts ./scripts
COPY runner/assets ./assets
RUN npm install --no-save typescript@~5.9.3 @types/node@^22.20.5 \
 && npm run build

FROM docker:27.5.1-cli AS docker-cli

FROM node:22.23.4-slim AS runner
ENV NODE_ENV=production
ENV KINTSUGI_RUNNER_PORT=8099
RUN groupadd --system --gid 1001 runner \
 && useradd --system --uid 1001 --gid runner --home-dir /home/runner --shell /usr/sbin/nologin runner
COPY --from=docker-cli /usr/local/bin/docker /usr/local/bin/docker
WORKDIR /app
COPY runner/package.json ./
COPY --from=builder /app/dist ./dist
COPY runner/assets ./assets
RUN chown -R runner:runner /app
USER runner
EXPOSE 8099
ENTRYPOINT ["node", "/app/dist/main.js"]
CMD ["serve"]
