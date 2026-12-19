# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The reverse proxy (ADR 0030): the official nginx image, Alpine variant,
# pinned by digest, with this folder's configuration copied in, so nothing
# is mounted from the host. compose.stack.yaml runs it as the nginx user.

FROM nginx:1.31.6-alpine@sha256:df221db836e1754089190208cee7eeda94f233197056426eda74a43ab1abeac2

# Alpine's fixes reach its package mirror days before a new nginx image, and
# the release scan refuses any fixed HIGH or CRITICAL finding, so take them
# at build time rather than wait for the next digest.
RUN apk upgrade --no-cache

# COPY --chmod would give the folders it makes the files' mode, with no
# search bit, so the nginx user could open nothing in them.
RUN install -d -m 0755 /etc/nginx/proxy/templates /etc/nginx/proxy/templates-embed
COPY --chmod=0444 nginx.conf limits.conf forward.conf app.conf web.conf acme.conf /etc/nginx/proxy/
COPY --chmod=0444 templates/sites.conf.template /etc/nginx/proxy/templates/
# With an embed host, NGINX_ENVSUBST_TEMPLATE_DIR names this folder instead
# (compose.embed.yaml): the same sites, and the embed host's.
COPY --chmod=0444 templates/sites.conf.template embed/embed.conf.template /etc/nginx/proxy/templates-embed/
# After the image's own 20-envsubst-on-templates.sh: writes conf.d's
# trusted-proxies file when TPS_PROXY_TRUSTED_ADDRESSES is set (#234).
COPY --chmod=0555 trusted-proxies.sh /docker-entrypoint.d/25-trusted-proxies.sh
USER 101:101
CMD ["nginx", "-c", "/etc/nginx/proxy/nginx.conf", "-g", "daemon off;"]
