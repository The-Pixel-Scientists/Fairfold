#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Run by the image's entrypoint before nginx starts (docker-entrypoint.d).
# With TPS_PROXY_TRUSTED_ADDRESSES set, nginx takes the client's address from
# the X-Forwarded-For that a proxy at one of those addresses sends, so the
# per-client limits and the address the API records are the visitor's, not
# the front proxy's. Unset, as by default, X-Forwarded-For is ignored and the
# client is whoever connected.
#
#   TPS_PROXY_TRUSTED_ADDRESSES   addresses or CIDR ranges, separated by
#                                 spaces or commas, such as 10.0.0.5 or
#                                 192.0.2.0/24
#
# Only list a proxy you run: anyone at a listed address can claim to be any
# visitor.

set -eu

out="${TPS_PROXY_CONF_DIR:-/etc/nginx/conf.d}/00-trusted-proxies.conf"
trap 'rm -f "$out.new"' EXIT
addresses=$(printf '%s' "${TPS_PROXY_TRUSTED_ADDRESSES:-}" | tr ',' ' ')

if [ -z "$(printf '%s' "$addresses" | tr -d ' \t')" ]; then
  rm -f "$out"
  exit 0
fi

{
  echo "# Written by trusted-proxies.sh from TPS_PROXY_TRUSTED_ADDRESSES."
  for address in $addresses; do
    case $address in
      *[!0-9A-Fa-f:./]* | */*/* | '')
        echo "TPS_PROXY_TRUSTED_ADDRESSES holds '$address', which is not an address or CIDR range." >&2
        exit 1
        ;;
    esac
    echo "set_real_ip_from $address;"
  done
  echo "real_ip_header X-Forwarded-For;"
  # The client is the last address in the header that is not a listed proxy,
  # so a visitor cannot put an address of their choosing in front of it.
  echo "real_ip_recursive on;"
} >"$out.new"
mv "$out.new" "$out"
echo "trusted-proxies.sh: client addresses come from X-Forwarded-For sent by: $addresses"
