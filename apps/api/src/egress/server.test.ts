// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The outgoing proxy with the API's own clients in front of it and a local
// HTTPS server behind it. Names resolve to public addresses and the dial goes
// to the stub, so the list, the address policy and the tunnel are the real
// ones.

import type { Server } from 'node:http';
import { get } from 'node:https';
import {
  connect,
  createServer,
  type AddressInfo,
  type Server as NetServer,
  type Socket,
} from 'node:net';

import { buildConnector } from 'undici';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { startStub, testResolve, type Stub } from '../../test/outbound-stub.ts';
import { OutboundHttpsAgent } from '../outbound/agents.ts';
import { createOutboundDispatcher } from '../outbound/dispatcher.ts';
import { fetchThrough, type Destination } from '../outbound/pinned.ts';
import { openTunnel, proxiedTxtLookup } from '../outbound/tunnel.ts';
import { parseAllowList } from './allow.ts';
import { createEgressServer, type EgressEvent, type EgressOptions } from './server.ts';

const LIST =
  'stub.test wrong-name.test private.test metadata.test loopback.test mixed.test missing.test';

let stub: Stub;
let events: EgressEvent[];
let dials: string[];
const running: (() => Promise<unknown>)[] = [];

const listen = async (server: Server | NetServer): Promise<Destination> => {
  // Node.js forgets a connection once it is a tunnel, so these are kept here.
  const open = new Set<Socket>();
  server.on('connection', (socket: Socket) => open.add(socket));
  running.push(() => {
    for (const socket of open) socket.destroy();
    return new Promise((resolve) => server.close(resolve));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { host: '127.0.0.1', port: (server.address() as AddressInfo).port };
};

const proxy = (options: Partial<EgressOptions> = {}): Promise<Destination> => {
  events = [];
  dials = [];
  return listen(
    createEgressServer({
      allowed: parseAllowList(LIST).allowed,
      privateAddresses: false,
      resolve: testResolve,
      record: (event) => events.push(event),
      dial: (address, port) => {
        dials.push(`${address}:${String(port)}`);
        return connect({ host: '127.0.0.1', port: stub.port, allowHalfOpen: true });
      },
      ...options,
    }),
  );
};

const through = (at: Destination): typeof fetch =>
  fetchThrough(
    createOutboundDispatcher({
      proxy: at,
      // The API cannot resolve anything itself, so nothing may ask it to.
      resolve: () => Promise.reject(new Error('resolved in the API')),
      connector: buildConnector({ ca: stub.ca, timeout: 2_000, allowH2: false }),
    }),
  );

const failure = async (request: Promise<unknown>): Promise<unknown> => {
  try {
    await request;
  } catch (error) {
    const { cause, code } = error as { cause?: { code?: unknown }; code?: unknown };
    return cause?.code ?? code ?? error;
  }
  return 'it succeeded';
};

beforeAll(async () => {
  stub = await startStub((request, response) => {
    if (request.url === '/away') response.writeHead(302, { location: 'https://other.test/' }).end();
    else response.end('arrived');
  });
});

afterEach(async () => {
  await Promise.all(running.splice(0).map((stop) => stop()));
});

afterAll(() => stub.close());

describe('an allowed host', () => {
  it('is reached at the address the proxy checked, with TLS to the host itself', async () => {
    const response = await through(await proxy())('https://stub.test/');

    expect(await response.text()).toBe('arrived');
    expect(dials).toEqual(['93.184.216.34:443']);
    expect(events).toEqual([{ outcome: 'opened', target: 'stub.test', port: 443 }]);
    expect(stub.serverNames.at(-1)).toBe('stub.test');
  });

  it('is reached through the node:https agent too', async () => {
    const at = await proxy();
    const agent = new OutboundHttpsAgent({ proxy: at });
    const body = await new Promise<string>((resolve, reject) => {
      get('https://stub.test/', { agent, ca: stub.ca }, (response) => {
        response.setEncoding('utf8').on('data', resolve);
      }).on('error', reject);
    });

    expect(body).toBe('arrived');
    expect(dials).toEqual(['93.184.216.34:443']);
  });

  it('still has its certificate checked', async () => {
    expect(await failure(through(await proxy())('https://wrong-name.test/'))).toBe(
      'ERR_TLS_CERT_ALTNAME_INVALID',
    );
  });
});

describe('a refusal', () => {
  it.each([
    ['https://other.test/', 'host_not_allowed'],
    ['https://stub.test:8443/', 'host_not_allowed'],
    ['https://93.184.216.34/', 'host_not_allowed'],
    ['https://[2606:2800:220:1::1]/', 'host_not_allowed'],
    ['https://private.test/', 'address_refused'],
    ['https://metadata.test/', 'address_refused'],
    ['https://loopback.test/', 'address_refused'],
    ['https://mixed.test/', 'address_refused'],
    ['https://missing.test/', 'unresolvable'],
  ])('%s is %s, and nothing is dialled', async (url, code) => {
    expect(await failure(through(await proxy())(url))).toBe(code);
    expect(dials).toEqual([]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ reason: code });
  });

  it('covers a redirect to a host that is not on the list', async () => {
    expect(await failure(through(await proxy())('https://stub.test/away'))).toBe(
      'host_not_allowed',
    );
  });

  it('stops plain HTTP before the proxy is asked', async () => {
    expect(await failure(through(await proxy())('http://stub.test/'))).toBe('scheme_refused');
    expect(events).toEqual([]);
  });
});

describe('a destination the operator set', () => {
  it('may be at a private address on the fixed listener alone', async () => {
    const at = await proxy({ privateAddresses: true });
    const socket = await openTunnel(at, { host: 'private.test', port: 443 }, 2_000);
    socket.destroy();

    expect(dials).toEqual(['10.0.0.5:443']);
  });
});

describe('failures', () => {
  it('says a host that cannot be connected to is unreachable', async () => {
    const at = await proxy({ dial: () => connect({ host: '127.0.0.1', port: 1 }) });

    expect(await failure(through(at)('https://stub.test/'))).toBe('unreachable');
    expect(events).toEqual([
      { outcome: 'failed', target: 'stub.test', port: 443, reason: 'unreachable' },
    ]);
  });

  it('says so when the proxy itself is not there', async () => {
    const gone = { host: '127.0.0.1', port: 1 };

    expect(await failure(openTunnel(gone, { host: 'stub.test', port: 443 }, 2_000))).toBe(
      'unreachable',
    );
  });

  it('gives up on a proxy that does not answer', async () => {
    const silent = await listen(createServer(() => undefined));

    expect(await failure(openTunnel(silent, { host: 'stub.test', port: 443 }, 50))).toBe('timeout');
  });

  it('closes a tunnel nothing crosses', async () => {
    const at = await proxy({ idleMs: 50 });
    const socket = await openTunnel(at, { host: 'stub.test', port: 443 }, 2_000);

    await new Promise((resolve) => socket.once('close', resolve).resume());
    expect(socket.destroyed).toBe(true);
  });
});

describe('sign-in domain records', () => {
  const asked: string[] = [];
  const lookupTxt = (name: string): Promise<string[][]> => {
    asked.push(name);
    return name.endsWith('.example.org')
      ? Promise.resolve([['sso-verification=', 'token']])
      : Promise.reject(Object.assign(new Error(), { code: 'ENODATA' }));
  };

  it('are read by the proxy', async () => {
    const at = await proxy({ lookupTxt });

    expect(await proxiedTxtLookup(at, '_sso-verification.example.org')).toEqual([
      ['sso-verification=', 'token'],
    ]);
    expect(await failure(proxiedTxtLookup(at, '_sso-verification.none.example'))).toBe('ENOTFOUND');
  });

  it('are the only records it reads, and only where it is told to', async () => {
    const at = await proxy({ lookupTxt });
    asked.length = 0;

    expect(await failure(proxiedTxtLookup(at, 'secret-data.example.org'))).toBe('unreachable');
    expect(asked).toEqual([]);
    expect(await failure(proxiedTxtLookup(await proxy(), '_sso-verification.example.org'))).toBe(
      'unreachable',
    );
  });
});
