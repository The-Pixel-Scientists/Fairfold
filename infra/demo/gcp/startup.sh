#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The demo server's start-up script (docs/demo/gcp.md). Compute Engine runs
# it as root on every boot. It installs Docker, Node.js, Git and certbot if
# they are missing, makes the `fairfold` user, clones the repository on the
# first boot only, puts fairfold.sh on the path as `fairfold`, and starts the
# stack with `fairfold start`. Everything it reads comes from the instance's
# metadata:
#
#   fairfold-ref           the branch or tag to clone on the first boot (main)
#   fairfold-console-host  the console's public host, such as console.demo.example.org
#   fairfold-portal-host   the portal's public host
#   fairfold-acme-email    the address Let's Encrypt writes to about the certificate
#
# Read what it did with: sudo journalctl -u google-startup-scripts.service

set -euo pipefail

readonly REPOSITORY=https://github.com/The-Pixel-Scientists/Fairfold.git
readonly NODE_VERSION=26.12.1
readonly CHECKOUT=/home/fairfold/Fairfold

meta() {
  curl --fail --silent --header 'Metadata-Flavor: Google' \
    "http://metadata.google.internal/computeMetadata/v1/instance/attributes/$1" || true
}

export DEBIAN_FRONTEND=noninteractive

# Docker Engine and Compose from Docker's own repository: Debian's are too old
# for compose.public.yaml's `!override`. mirror.gcr.io is Google's copy of
# Docker Hub, so image pulls do not meet Docker Hub's anonymous limit.
if ! command -v docker >/dev/null; then
  apt-get update
  apt-get install --yes ca-certificates curl gnupg
  install -m 0755 -d /etc/apt/keyrings
  curl --fail --silent --show-error --location https://download.docker.com/linux/debian/gpg \
    -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  # shellcheck disable=SC1091
  codename=$(. /etc/os-release && echo "$VERSION_CODENAME")
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian $codename stable" \
    >/etc/apt/sources.list.d/docker.list
  mkdir -p /etc/docker
  echo '{"registry-mirrors":["https://mirror.gcr.io"]}' >/etc/docker/daemon.json
  apt-get update
  apt-get install --yes docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
for package in git certbot xz-utils; do
  dpkg --status "$package" >/dev/null 2>&1 || apt-get install --yes "$package"
done

# Node.js, the version in .node-version, checked against the release's checksums.
if [ "$(/opt/node/bin/node --version 2>/dev/null || true)" != "v$NODE_VERSION" ]; then
  work=$(mktemp -d)
  tarball="node-v$NODE_VERSION-linux-x64.tar.xz"
  curl --fail --silent --show-error --location --output "$work/$tarball" \
    "https://nodejs.org/dist/v$NODE_VERSION/$tarball"
  curl --fail --silent --show-error --location --output "$work/SHASUMS256.txt" \
    "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$work" && grep " $tarball\$" SHASUMS256.txt | sha256sum --check --strict)
  rm -rf /opt/node
  mkdir -p /opt/node
  tar --extract --xz --file "$work/$tarball" --directory /opt/node --strip-components 1
  rm -rf "$work"
  /opt/node/bin/npm install --global --ignore-scripts corepack@0.36.0
  /opt/node/bin/corepack enable --install-directory /opt/node/bin
fi
for tool in node npm npx corepack pnpm; do
  ln -sf "/opt/node/bin/$tool" "/usr/local/bin/$tool"
done

if ! id fairfold >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash fairfold
fi
usermod --append --groups docker fairfold

# The first boot only: later updates are `sudo fairfold update <ref>`.
if [ ! -d "$CHECKOUT/.git" ]; then
  ref=$(meta fairfold-ref)
  runuser -u fairfold -- git clone --branch "${ref:-main}" "$REPOSITORY" "$CHECKOUT"
fi
install -m 0755 "$CHECKOUT/infra/demo/gcp/fairfold.sh" /usr/local/bin/fairfold

exec /usr/local/bin/fairfold start
