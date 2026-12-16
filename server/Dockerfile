# Backend-only Dockerfile (for deployments where Nginx/CDN serves frontend `dist/`)
FROM oven/bun:1-alpine

WORKDIR /app

# git is required for per-user Git history & three-way merge
RUN apk add --no-cache git ca-certificates \
  && addgroup -S ohmymarkdown \
  && adduser -S -G ohmymarkdown ohmymarkdown \
  && mkdir -p /data/md-online \
  && chown -R ohmymarkdown:ohmymarkdown /data/md-online /app

COPY --chown=ohmymarkdown:ohmymarkdown package.json ./
RUN bun install --production

COPY --chown=ohmymarkdown:ohmymarkdown *.ts ./

USER ohmymarkdown

ENV NODE_ENV=production
ENV PORT=18100
ENV HOST=0.0.0.0
ENV DATA_DIR=/data/md-online

VOLUME ["/data/md-online"]

EXPOSE 18100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 18100) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "index.ts"]
