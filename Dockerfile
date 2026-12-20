# Multi-stage production Dockerfile for Swiggy TruePrice (single Cloud Run service)
FROM node:22-alpine AS builder
WORKDIR /app

# Copy workspace manifests first for layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY apps/mcp-server/package.json ./apps/mcp-server/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci

# Copy workspace sources (never copies .env / .trueprice_session.enc via .dockerignore)
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
COPY apps/web ./apps/web

# Build shared -> api -> web
RUN npm run build --workspace=packages/shared \
  && npm run build --workspace=apps/api \
  && npm run build --workspace=apps/web

# Prune devDependencies for lean runtime image
RUN npm prune --omit=dev

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8080
ENV DISABLE_LOCAL_MCP=true

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/shared/data ./packages/shared/data
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist

USER node
EXPOSE 8080
CMD ["node", "apps/api/dist/index.js"]
