// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The outgoing proxy (ADR 0010, "Outgoing proxy"): one listener of it. It
// takes CONNECT and nothing else, checks the host against its list, resolves
// the name once and connects to the address it checked, exactly as the API
// does when it calls out directly. The bytes inside a tunnel are TLS between
// the two ends, which it can neither read nor change.
//
// The main process opens two listeners. The public one takes any allowed host
// at a public address. The fixed one takes only the hosts the operator's own
// settings name, at any address, because a mail relay may be on the
// operator's network. They are apart so that an address an organisation
// enters, which only ever goes to the first, cannot reach the second's.

import { Resolver } from 'node:dns/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { connect, Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import { checkedAddress, systemResolve, type Resolve } from '../outbound/connect.ts';
import { OutboundError, type OutboundCode } from '../outbound/errors.ts';
import { LIMITS } from '../outbound/limits.ts';
import { REFUSED_HEADER } from '../outbound/tunnel.ts';
import { isAllowed, normalHost, type Allowed } from './allow.ts';

export interface EgressEvent {
  readonly outcome: 'opened' | 'refused' | 'failed';
  readonly target: string;
  readonly port: number;
  readonly reason?: OutboundCode;
}

export interface EgressOptions {
  readonly allowed: readonly Allowed[];
  /** Whether a host on the list may be at a private address. */
  readonly privateAddresses: boolean;
  /** Told of every CONNECT, for the log. */
  readonly record: (event: EgressEvent) => void;
  readonly resolve?: Resolve;
  /** Reads TXT records for sign-in domain checks. Left out, the listener answers none. */
  readonly lookupTxt?: (name: string) => Promise<string[][]>;
  /** Opens the connection to the checked address. Tests replace it. */
  readonly dial?: (address: string, port: number) => Socket;
  readonly connectMs?: number;
  readonly idleMs?: number;
}

/** A tunnel no byte has crossed for this long is closed. */
const IDLE_MS = 5 * 60_000;
const MAX_CONNECTIONS = 512;
const AUTHORITY = /^([a-z0-9.-]{1,253}):(\d{1,5})$/i;
/** The only records the API asks for (`auth/sso/domains.ts`). DNS could otherwise carry data out. */
const TXT_NAME = /^\/txt\/(_sso-verification\.[a-z0-9.-]{1,235})$/i;

const TXT_TIMEOUT_MS = 3_000;

export const systemTxt = (name: string): Promise<string[][]> =>
  new Resolver({ timeout: TXT_TIMEOUT_MS, tries: 2 }).resolveTxt(name);

const dialDirect = (address: string, port: number): Socket =>
  connect({ host: address, port, allowHalfOpen: true });

async function addressOf(options: EgressOptions, host: string): Promise<string> {
  const resolve = options.resolve ?? systemResolve;
  if (!options.privateAddresses) return checkedAddress(host, resolve);
  const [first] = await resolve(host).catch(() => []);
  if (first === undefined) throw new OutboundError('unresolvable');
  return first;
}

function dialled(options: EgressOptions, address: string, port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = (options.dial ?? dialDirect)(address, port);
    const timer = setTimeout(() => {
      socket.destroy(new OutboundError('timeout'));
    }, options.connectMs ?? LIMITS.connectMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.removeListener('error', reject);
      resolve(socket);
    });
    socket.once('error', reject).once('close', () => {
      clearTimeout(timer);
    });
  });
}

function join(client: Duplex, server: Socket, head: Buffer, idleMs: number): void {
  const close = (): void => {
    client.destroy();
    server.destroy();
  };
  client.on('error', close).on('close', close);
  server.on('error', close).on('close', close);
  // Each direction counts for both: a long upload has a silent answer.
  if (client instanceof Socket) client.setTimeout(0);
  let timer = setTimeout(close, idleMs);
  const busy = (): void => {
    timer = timer.refresh();
  };
  server.once('close', () => {
    clearTimeout(timer);
  });
  client.on('data', busy);
  server.on('data', busy);
  if (head.length > 0) server.write(head);
  client.pipe(server).pipe(client);
}

export function createEgressServer(options: EgressOptions): Server {
  const answer = (client: Duplex, status: string, reason: OutboundCode): void => {
    client.end(
      `HTTP/1.1 ${status}\r\n${REFUSED_HEADER}: ${reason}\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`,
    );
  };

  async function open(request: IncomingMessage, client: Duplex, head: Buffer): Promise<void> {
    // The client may go away at any point below.
    client.on('error', () => client.destroy());
    const [, name, digits] = AUTHORITY.exec(request.url ?? '') ?? [];
    const target = name === undefined ? '' : normalHost(name);
    const port = Number(digits ?? 0);
    const event = { target, port };
    if (!isAllowed(options.allowed, target, port)) {
      options.record({ outcome: 'refused', ...event, reason: 'host_not_allowed' });
      answer(client, '403 Forbidden', 'host_not_allowed');
      return;
    }
    try {
      const server = await dialled(options, await addressOf(options, target), port);
      if (client.destroyed) {
        server.destroy();
        return;
      }
      options.record({ outcome: 'opened', ...event });
      client.write('HTTP/1.1 200 Connection established\r\n\r\n');
      join(client, server, head, options.idleMs ?? IDLE_MS);
    } catch (error) {
      const reason = error instanceof OutboundError ? error.code : 'unreachable';
      const refused = reason === 'address_refused';
      options.record({ outcome: refused ? 'refused' : 'failed', ...event, reason });
      answer(client, refused ? '403 Forbidden' : '502 Bad Gateway', reason);
    }
  }

  async function plain(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.method === 'GET' && request.url === '/health') {
      response.writeHead(204).end();
      return;
    }
    const [, name] = TXT_NAME.exec(request.url ?? '') ?? [];
    if (request.method !== 'GET' || name === undefined || options.lookupTxt === undefined) {
      response.writeHead(405).end();
      return;
    }
    try {
      const records = await options.lookupTxt(name);
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(records));
    } catch (error) {
      const { code } = error as { code?: unknown };
      response.writeHead(code === 'ENOTFOUND' || code === 'ENODATA' ? 404 : 502).end();
    }
  }

  const server = createServer((request, response) => void plain(request, response));
  server.on('connect', (request, client, head) => void open(request, client, head));
  server.maxConnections = MAX_CONNECTIONS;
  return server;
}
