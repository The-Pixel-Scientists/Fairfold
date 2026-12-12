#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The backup container's entrypoint (compose.yaml): the backup job and the
# restore drill reach a database or store without TLS only on loopback, so
# this passes 127.0.0.1:5432 to PostgreSQL and 127.0.0.1:8333 to SeaweedFS,
# over the deployment's internal networks, then runs the command.

set -eu

node --eval "
const net = require('node:net');
for (const [port, host] of [[5432, 'postgres'], [8333, 'seaweedfs']]) {
  net.createServer((client) => {
    const server = net.connect(port, host);
    client.on('error', () => server.destroy());
    server.on('error', () => client.destroy());
    client.pipe(server).pipe(client);
  }).listen(port, '127.0.0.1');
}
" &

tries=0
until node --eval "
const net = require('node:net');
let open = 0;
for (const port of [5432, 8333]) {
  net.connect(port, '127.0.0.1').on('connect', () => { if (++open === 2) process.exit(0); }).on('error', () => process.exit(1));
}
" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 50 ] || { echo 'The forwarders did not start.' >&2; exit 1; }
  sleep 0.2
done

exec "$@"
