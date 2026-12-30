// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The reverse proxy refuses a body over 1 MiB unless the path has a location
// of its own (infra/proxy/app.conf, ADR 0030). This holds every route that
// takes more to one, so a new upload cannot work in development and answer
// 413 on an installation (#379). infra/proxy/proxy.spec.ts checks the proxy
// itself.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { apiBasePath, isRawBody } from '@pixel-scientists/domain/api';
import { describe, expect, it } from 'vitest';

import { composeModules } from './modules.ts';
import { BODY_LIMIT_BYTES } from './server.ts';

const APP_CONF = fileURLToPath(new URL('../../../infra/proxy/app.conf', import.meta.url));
const MiB = 1024 * 1024;

interface Location {
  readonly pattern: RegExp;
  readonly maxBytes: number;
  readonly checksSession: boolean;
}

/** The regular-expression locations, in file order: nginx takes the first that matches. */
const locations: Location[] = [
  ...readFileSync(APP_CONF, 'utf8').matchAll(/^location ~ (\S+) \{\n([\s\S]*?)^\}/gm),
].map(([, pattern = '', body = '']) => ({
  pattern: new RegExp(pattern),
  maxBytes: Number(/client_max_body_size (\d+)m;/.exec(body)?.[1]) * MiB,
  checksSession: body.includes('auth_request /.session;'),
}));

const publicTenants = {
  tenant: () => Promise.resolve(undefined),
  logo: () => Promise.resolve(undefined),
  portalCss: () => Promise.resolve(undefined),
  rounds: () => Promise.resolve([]),
  roundChecks: () => Promise.resolve([]),
  embedOrigins: () => Promise.resolve([]),
};

/** Every route that takes more than the proxy's 1 MiB for an ordinary request. */
const large = composeModules({ publicTenants })
  .routes.map(({ contract, bodyLimit }) => ({
    name: `${contract.method} ${contract.path}`,
    method: contract.method,
    path: `${apiBasePath}${contract.path.replace(/:\w+/g, '0192f0c1-2222-7000-8000-000000000001')}`,
    maxBytes: isRawBody(contract.body) ? contract.body.maxBytes : (bodyLimit ?? BODY_LIMIT_BYTES),
  }))
  .filter(({ maxBytes }) => maxBytes > MiB);

describe('the reverse proxy’s body limits', () => {
  it('are read from its configuration', () => {
    expect(locations.length).toBeGreaterThan(0);
    expect(large.map(({ name }) => name)).toContain('POST /console/visit-files');
  });

  it.each(large)('let $name take what the API does, after a session check', (route) => {
    const location = locations.find(({ pattern }) => pattern.test(route.path));

    expect(route.method).toBe('POST');
    expect(location?.maxBytes).toBeGreaterThanOrEqual(route.maxBytes);
    expect(location?.checksSession).toBe(true);
  });
});
