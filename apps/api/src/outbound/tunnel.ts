// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The way out through the install's own outgoing proxy (ADR 0010, "Outgoing
// proxy"), when the Compose kit turns it on. The API and worker then have no
// route to the internet and cannot resolve an outside name. Every connection
// that leaves is a CONNECT to `src/egress`, which holds the list of allowed
// hosts, resolves the name, applies the same address policy and connects to
// the address it checked. TLS runs end to end inside the tunnel, so the proxy
// sees a host name and a port and nothing else.
//
// TPS_EGRESS_PROXY_HOST names that proxy, never one of the operator's own: a
// proxy that does not check addresses would undo the address policy, which is
// why HTTP_PROXY and HTTPS_PROXY are still refused (proxy.ts).

import { request } from 'node:http';
import { connect, type Socket } from 'node:net';

import { bareHost } from './connect.ts';
import { OutboundError, type OutboundCode } from './errors.ts';
import type { Destination } from './pinned.ts';

/** Any allowed host at a public address. What an organisation enters goes here, and nowhere else. */
export const PUBLIC_PORT = 3128;
/** The destinations the operator's settings name, such as the mail relay, at any address. */
export const FIXED_PORT = 3129;

/** Says why the proxy refused, in the answer to a CONNECT. */
export const REFUSED_HEADER = 'x-refused';

const HOST_NAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;
const SETTING = 'TPS_EGRESS_PROXY_HOST';

type Env = Readonly<Record<string, string | undefined>>;

export function egressProblems(env: Env): string[] {
  const host = env[SETTING];
  return !host || HOST_NAME.test(host)
    ? []
    : [`${SETTING} must be the host name of the kit's outgoing proxy, without a port.`];
}

/** The proxy's listener on `port`, or undefined when calls go out directly. */
export function egressProxy(port: number, env: Env = process.env): Destination | undefined {
  const host = env[SETTING];
  return host ? { host, port } : undefined;
}

const REFUSALS: ReadonlySet<string> = new Set<OutboundCode>([
  'host_not_allowed',
  'address_refused',
  'unresolvable',
]);

const refusal = (reason: unknown): OutboundCode =>
  typeof reason === 'string' && REFUSALS.has(reason) ? (reason as OutboundCode) : 'unreachable';

/**
 * A connection to `target` through the proxy, ready for the TLS or SMTP
 * greeting. The caller limits the time from here on.
 */
export function openTunnel(
  proxy: Destination,
  target: Destination,
  timeoutMs: number,
): Promise<Socket> {
  const host = bareHost(target.host);
  const authority = `${host.includes(':') ? `[${host}]` : host}:${String(target.port)}`;
  return new Promise((resolve, reject) => {
    // Its own connection, because the global agents refuse plain HTTP.
    const call = request({
      method: 'CONNECT',
      path: authority,
      headers: { host: authority },
      createConnection: () => connect({ host: proxy.host, port: proxy.port }),
    });
    const timer = setTimeout(() => {
      call.destroy(new OutboundError('timeout'));
    }, timeoutMs).unref();
    call.once('connect', (response, socket, head) => {
      clearTimeout(timer);
      if (response.statusCode !== 200) {
        socket.destroy();
        reject(new OutboundError(refusal(response.headers[REFUSED_HEADER])));
        return;
      }
      if (head.length > 0) socket.unshift(head);
      resolve(socket);
    });
    call.once('response', (response) => {
      clearTimeout(timer);
      response.destroy();
      reject(new OutboundError('unreachable'));
    });
    call.once('error', (error) => {
      clearTimeout(timer);
      reject(error instanceof OutboundError ? error : new OutboundError('unreachable'));
    });
    call.end();
  });
}

const MAX_TXT_BYTES = 64 * 1024;

/**
 * The TXT records of a name, read by the proxy, which can reach the DNS. It
 * answers for sign-in domain checks alone. Fails as the system resolver does,
 * with the code ENOTFOUND, when there are none.
 */
export function proxiedTxtLookup(proxy: Destination, name: string): Promise<string[][]> {
  return new Promise((resolve, reject) => {
    const call = request(
      {
        path: `/txt/${encodeURIComponent(name)}`,
        headers: { host: proxy.host },
        createConnection: () => connect({ host: proxy.host, port: proxy.port }),
      },
      (response) => {
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on('data', (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > MAX_TXT_BYTES) call.destroy(new OutboundError('body_too_large'));
          else chunks.push(chunk);
        });
        response.on('end', () => {
          if (response.statusCode === 404) {
            reject(Object.assign(new Error('No such record.'), { code: 'ENOTFOUND' }));
          } else if (response.statusCode === 200) {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as string[][]);
          } else reject(new OutboundError('unreachable'));
        });
      },
    );
    call.once('error', reject);
    call.end();
  });
}
