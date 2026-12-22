# 50agents in one container: the screens are built once, then the server (Hono on Node 24, SQLite in /data) serves them.
#   docker compose up -d        (reads .env; see README, "Run it with Docker")
# Node 24+ is required: storage is node:sqlite.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# no install scripts: the only one is `prepare` (git hooks), which a container doesn't need
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=5300 \
    HOST=0.0.0.0 \
    DATA_DIR=/data \
    AUTH_MODE=password
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 5300
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5300)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "src/server/index.ts"]
