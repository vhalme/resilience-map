# One image build for the local stack (compose.yaml). Development-grade: it keeps dev
# dependencies and runs TypeScript through tsx. Production images come with Phase 7 (Helm).
FROM node:24-slim AS base
RUN npm install -g pnpm@10.24.0
WORKDIR /repo

# Manifests first, so the dependency layer is cached until a manifest changes
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# Every workspace package's manifest: a package missing here gets no dependencies installed
# and fails only when the container starts (it happened with packages/crypto).
# scripts/check-dockerfile.py (in pnpm check) enforces this.
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/crypto/package.json packages/crypto/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY services/aggregator-a/package.json services/aggregator-a/
RUN pnpm install --frozen-lockfile --ignore-scripts

COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
COPY services/aggregator-a services/aggregator-a

FROM base AS migrate
CMD ["pnpm", "--filter", "@resmap/db", "migrate"]

FROM base AS api
USER node
EXPOSE 3000
CMD ["pnpm", "--filter", "@resmap/api", "start"]

FROM base AS aggregator-a
USER node
EXPOSE 3201
CMD ["pnpm", "--filter", "@resmap/aggregator-a", "start"]

FROM base AS web
RUN pnpm --filter @resmap/web build \
  # vite writes a compiled copy of its config here at start-up; the only writable path
  && mkdir -p apps/web/node_modules/.vite-temp \
  && chown node:node apps/web/node_modules/.vite-temp
USER node
EXPOSE 8080
CMD ["pnpm", "--filter", "@resmap/web", "preview"]
