# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The console or portal release image (ADRs 0005 and 0006): the production
# build, served by scripts/web-server.ts with the Content Security Policy and
# a fresh nonce on each page. It forwards /api/ to the API at
# http://api:3000, so the app reaches the API on its own origin; to use
# another address, run it with the same command and another --api. The
# portal's image is also the embed host's (ADR 0035): the same command with
# --embed <embed origin> serves its embed.html instead
# (infra/compose/compose.embed.yaml).
#
#   docker build --file infra/docker/web.Dockerfile --build-arg APP=console .
#
# Build context: the repository root. web.Dockerfile.dockerignore lists the
# only files sent.
#
# Every stage runs on Node.js 26 on Debian 13 slim, pinned by digest. ADR 0026
# compares it with distroless and records the scan counts.

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5 AS build

ARG APP
WORKDIR /app
# Corepack at an exact version (ADR 0026); it installs pnpm from
# packageManager and checks its hash.
RUN npm install --global --ignore-scripts corepack@0.36.0 && corepack enable
COPY . .
RUN --mount=type=cache,id=tps-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --filter "@pixel-scientists/${APP}..."
# The component gallery and the design previews are for development only. A
# build that kept them, for example one run with NODE_ENV=development, must
# never ship: not their routes, their titles or their chunks.
RUN pnpm --filter "@pixel-scientists/${APP}" build \
    && if grep -rqE '/dev/components|Component gallery|/dev/preview|Design preview' "apps/${APP}/dist" \
      || find "apps/${APP}/dist/assets" \( -name '*Gallery*' -o -name 'PreviewApp*' \) | grep -q .; then \
      echo "apps/${APP}/dist holds development-only pages. Build it for production." >&2; \
      exit 1; \
    fi

FROM node:26.13.1-trixie-slim@sha256:abe7e5a82b61a8ef67b315b85497c9e65173387ccf2f4a029248184b8e020be5

# The base image can trail Debian's security fixes, which the release scan fails on.
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
ARG APP
# Node.js is all the server needs. npm, Corepack and Yarn would only add code to patch.
RUN rm -rf /usr/local/lib/node_modules /opt/yarn-* /usr/local/bin/npm /usr/local/bin/npx \
    /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=build /app/apps/${APP}/dist dist
COPY --from=build /app/scripts/web-server.ts web-server.ts
# The release workflow builds each tag with --build-arg TPS_RELEASE=<tag>;
# /release.txt then names it, so anyone can see which release a site runs.
ARG TPS_RELEASE=""
RUN if [ -n "$TPS_RELEASE" ]; then printf '%s\n' "$TPS_RELEASE" > dist/release.txt; fi
USER node
EXPOSE 8080
# The favicon is in every build and served in both modes.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["node", "--eval", "fetch('http://127.0.0.1:8080/favicon.svg').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "web-server.ts", "--root", "dist", "--host", "0.0.0.0", "--port", "8080", "--api", "http://api:3000"]
