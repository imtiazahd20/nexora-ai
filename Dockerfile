# NEXORA AI: self-hosting image. Build: docker compose build   Run: docker compose up -d
FROM node:20-bookworm-slim AS build
WORKDIR /app
# better-sqlite3 compiles a native module
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 NEXORA_DB_PATH=/data/nexora.sqlite NEXORA_UPLOAD_DIR=/data/uploads
COPY --from=build /app ./
RUN mkdir -p /data && chown -R node:node /data /app/.next
USER node
EXPOSE 3000
VOLUME ["/data"]
# Bind to all interfaces so the container port can be published (the npm script binds to localhost only).
CMD ["npx", "next", "start", "-H", "0.0.0.0", "-p", "3000"]
