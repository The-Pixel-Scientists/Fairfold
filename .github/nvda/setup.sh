#!/bin/bash
# Fairfold with the demo data, inside WSL, on the ports Windows then opens.
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update -q >/dev/null
apt-get install -yq docker.io docker-compose-v2 docker-buildx xz-utils curl git iptables ca-certificates >/dev/null
docker info >/dev/null 2>&1 || service docker start || (setsid nohup dockerd >/var/log/dockerd.log 2>&1 &)
for _ in $(seq 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
docker info | head -5
git config --global --add safe.directory '*'
git clone -q "$1" /root/Fairfold
cd /root/Fairfold
v=$(cat .node-version)
cd /tmp
curl -fsSLO "https://nodejs.org/dist/v$v/node-v$v-linux-x64.tar.xz"
curl -fsSL "https://nodejs.org/dist/v$v/SHASUMS256.txt" | grep "node-v$v-linux-x64.tar.xz" | sha256sum -c
tar -xJf "node-v$v-linux-x64.tar.xz" -C /usr/local --strip-components=1
npm install --global --ignore-scripts --force corepack@0.36.0 >/dev/null
corepack enable
cd /root/Fairfold
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
pnpm install --frozen-lockfile >/tmp/install.log 2>&1 || { tail -40 /tmp/install.log; exit 1; }
(cd apps/console && NODE_ENV=production pnpm exec vite build --outDir /tmp/build-console >/dev/null 2>&1)
(cd apps/portal && NODE_ENV=production pnpm exec vite build --outDir /tmp/build-portal >/dev/null 2>&1)
docker compose --file infra/compose/compose.dev.yaml up --detach --wait >/tmp/compose.log 2>&1 || { tail -40 /tmp/compose.log; exit 1; }
node scripts/dev.ts bucket
pnpm db:migrate | tail -3
pnpm db:seed demo | tail -3
# The dev servers hold the ports, and the production builds answer on them.
TPS_DEMO=1 setsid nohup node scripts/dev.ts >/tmp/dev.log 2>&1 </dev/null &
cd apps/console && TPS_API_ORIGIN=http://127.0.0.1:41530 setsid nohup pnpm exec vite preview --outDir /tmp/build-console --host 127.0.0.1 --port 42531 --strictPort >/tmp/pc.log 2>&1 </dev/null &
cd /root/Fairfold/apps/portal && TPS_API_ORIGIN=http://127.0.0.1:41530 setsid nohup pnpm exec vite preview --outDir /tmp/build-portal --host 127.0.0.1 --port 42532 --strictPort >/tmp/pp.log 2>&1 </dev/null &
iptables -t nat -A OUTPUT -d 127.0.0.1/32 -p tcp --dport 41531 -j REDIRECT --to-ports 42531
iptables -t nat -A OUTPUT -d 127.0.0.1/32 -p tcp --dport 41532 -j REDIRECT --to-ports 42532
for _ in $(seq 60); do curl -fs http://127.0.0.1:41530/health/ready >/dev/null && curl -fs http://127.0.0.1:41531/ >/dev/null && break; sleep 1; done
curl -s http://127.0.0.1:41530/health/ready; echo; tail -5 /tmp/dev.log
