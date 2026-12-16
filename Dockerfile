# =============================================================================
# OhMyMarkdown — All-in-One Production Multi-Stage Dockerfile
# Builds Vite frontend + Bun backend + Git history runtime in a single image.
# =============================================================================

# Stage 1: Build Frontend SPA
FROM oven/bun:1-alpine AS frontend-builder
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src

RUN bun run build

# Stage 2: Minimal Runtime (Bun + Git + Built Frontend + Server)
FROM oven/bun:1-alpine AS runtime
WORKDIR /app

# git is required for per-user Git version history & 3-way merge
RUN apk add --no-cache git ca-certificates \
  && addgroup -S ohmymarkdown \
  && adduser -S -G ohmymarkdown ohmymarkdown \
  && mkdir -p /data/ohmymarkdown \
  && chown -R ohmymarkdown:ohmymarkdown /data/ohmymarkdown /app

COPY --chown=ohmymarkdown:ohmymarkdown server/package.json ./server/package.json
COPY --chown=ohmymarkdown:ohmymarkdown server/*.ts ./server/
COPY --from=frontend-builder --chown=ohmymarkdown:ohmymarkdown /app/dist ./dist

# Install server-only production dependencies (e.g. fflate for ZIP export/backup)
WORKDIR /app/server
RUN bun install --production

WORKDIR /app
USER ohmymarkdown

ENV NODE_ENV=production
ENV PORT=18100
ENV HOST=0.0.0.0
ENV DATA_DIR=/data/ohmymarkdown
ENV STATIC_DIR=/app/dist

VOLUME ["/data/ohmymarkdown"]
EXPOSE 18100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 18100) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "server/index.ts"]
