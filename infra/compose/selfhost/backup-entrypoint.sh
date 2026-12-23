#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# The backup container's entrypoint (compose.yaml): the backup job reaches a
# file store without TLS only on loopback, so this passes 127.0.0.1:8333 to
# SeaweedFS over the deployment's internal network, then runs the command.
# PostgreSQL needs no forwarder: the job connects to it directly, with TLS.

set -eu

node --eval "
const net = require('node:net');
net.createServer((client) => {
  const server = net.connect(8333, 'seaweedfs');
  client.on('error', () => server.destroy());
  server.on('error', () => client.destroy());
  client.pipe(server).pipe(client);
}).listen(8333, '127.0.0.1');
" &

tries=0
until node --eval "
require('node:net').connect(8333, '127.0.0.1')
  .on('connect', () => process.exit(0)).on('error', () => process.exit(1));
" 2>/dev/null; do
  tries=$((tries + 1))
  [ "$tries" -lt 50 ] || { echo 'The forwarder did not start.' >&2; exit 1; }
  sleep 0.2
done

exec "$@"
