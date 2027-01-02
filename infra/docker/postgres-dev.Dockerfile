# SPDX-License-Identifier: AGPL-3.0-or-later
#
# PostgreSQL for development (infra/compose/compose.dev.yaml): the pinned
# official image plus the roles script, which runs on the container's first
# start. The files are copied in rather than bind-mounted, so the image works
# wherever the checkout lives, including drives Docker cannot share.
#
# Build contexts, set by the Compose file:
#   default     infra/compose/postgres
#   db-scripts  packages/db/scripts

FROM postgres:16.16-bookworm@sha256:13549a9e842d6c688c77087e518976f54fa998fb961eeb642e9f86ff0af27caa

RUN install --directory --mode=0755 /tps
COPY --chmod=0755 initdb/10-roles.sh /docker-entrypoint-initdb.d/10-roles.sh
COPY --from=db-scripts --chmod=0644 roles.sql /tps/roles.sql

# The entrypoint supports running as the postgres user from the start, which
# it otherwise switches to after preparing the data directory as root.
USER postgres
