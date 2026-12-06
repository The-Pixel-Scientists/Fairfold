# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The hosted demo's seed and reset job (ADR 0051): packages/db with its
# migrations, migration tooling and seed code, packages/domain and the
# modules' sources the seed reads, and their production dependencies. It is
# never a release image: the release workflow does not build, sign or
# publish it, and release images still hold no seed code (ADR 0005). The
# demo's own script builds it. It holds no credential; the job mounts the
# migrator's password as the migrate job does.
#
#   node packages/db/seed/demo.ts seed    an empty, migrated database
#   node packages/db/seed/demo.ts reset   a demo database, wiped first (the default)
#
# Build context: the repository root. demo.Dockerfile.dockerignore lists the
# only files sent.

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build

WORKDIR /app
RUN npm install --global --ignore-scripts corepack@0.36.0 && corepack enable
COPY . .
RUN --mount=type=cache,id=tps-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm-store --filter "@pixel-scientists/db..."

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5

RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app /app
USER node
CMD ["node", "packages/db/seed/demo.ts", "reset"]
