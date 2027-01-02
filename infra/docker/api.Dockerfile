# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The API release image (ADR 0005): the API, packages/db with its migrations
# and migration tooling, packages/domain, and their production dependencies.
# The API itself is packed into a few files so that it starts quickly (ADR
# 0101); the worker and the one-off migrate job run in the same image, with
# other commands, from the source on Node.js's own type stripping. It holds no
# seed code, test or development credential.
#
# Build context: the repository root. api.Dockerfile.dockerignore lists the
# only files sent.
#
# Every stage runs on Node.js 26 on Debian 13 slim, pinned by digest. ADR 0026
# compares it with distroless and records the scan counts.

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build

WORKDIR /app
# Corepack at an exact version (ADR 0026); it installs pnpm from
# packageManager and checks its hash.
RUN npm install --global --ignore-scripts corepack@0.36.0 && corepack enable
COPY . .
RUN --mount=type=cache,id=tps-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm-store --filter "@pixel-scientists/api..."

# Checks every route contract, then packs the API. Its tools stay in this stage.
FROM build AS bundle
RUN --mount=type=cache,id=tps-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@pixel-scientists/api..." \
    && node apps/api/bundle.ts /bundle

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e

# The base image can trail Debian's security fixes, which the release scan fails on.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
# Node.js is all the API needs. npm, Corepack and Yarn would only add code to patch.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app /app
COPY --from=bundle /bundle /app/apps/api/dist
# The release workflow builds each tag with --build-arg TPS_RELEASE=<tag>, so
# GET /health names the release a deploy put there. Other builds leave it
# empty, which the API reads as unset.
ARG TPS_RELEASE=""
ENV TPS_RELEASE=$TPS_RELEASE
USER node
EXPOSE 3000
# Liveness only: GET /health needs no database, so a database outage leaves
# the container healthy and readiness is the platform's probe. It calls
# 127.0.0.1, which answers while TPS_API_HOST is 0.0.0.0 or loopback. The
# migrate job runs from this image too; Compose waits for it to exit, not on
# this check.
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD ["node", "--eval", "fetch('http://127.0.0.1:' + (process.env.TPS_API_PORT ?? 3000) + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/api/dist/main.js"]
