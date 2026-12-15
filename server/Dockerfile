FROM oven/bun:1-alpine

WORKDIR /app

COPY package.json ./
COPY types.ts ossClient.ts storage.ts events.ts index.ts ./

RUN mkdir -p /data/md-online

ENV NODE_ENV=production
ENV PORT=18100
ENV HOST=0.0.0.0
ENV DATA_DIR=/data/md-online

VOLUME ["/data/md-online"]

EXPOSE 18100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT || 18100) + '/api/v1/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["bun", "run", "index.ts"]
