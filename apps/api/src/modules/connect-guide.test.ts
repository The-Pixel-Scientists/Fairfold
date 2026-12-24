// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The developer guide to changes through the API
// (modules/connect/docs/changing-records.md) against the routes themselves:
// every change a client may make has an example there, each example's body is
// one its contract takes, and nothing there is a route a client cannot call.

import { readFileSync } from 'node:fs';

import { changesWithoutPersonalData } from '@pixel-scientists/connect/contracts';
import { clientChange, clientReach, type RouteContract } from '@pixel-scientists/domain/api';
import { clientChangePermissions } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { composeModules } from '../modules.ts';

const guide = readFileSync(
  new URL('../../../../modules/connect/docs/changing-records.md', import.meta.url),
  'utf8',
);

interface Example {
  readonly method: string;
  readonly path: string;
  readonly keyed: boolean;
  readonly body: unknown;
}

const examples: Example[] = [...guide.matchAll(/```http\n([\s\S]*?)```/g)].map(([, block]) => {
  const [head = '', body = ''] = (block ?? '').split('\n\n', 2);
  const [method = '', path = ''] = (head.split('\n', 1)[0] ?? '').split(' ');
  return {
    method,
    path,
    keyed: head.includes('\nIdempotency-Key: '),
    body: JSON.parse(body) as unknown,
  };
});

const open: RouteContract[] = composeModules({ publicTenants: {} as never })
  .routes.map(({ contract }) => contract)
  .filter((contract) => clientReach(contract) !== null);

const matches = (contract: RouteContract, { method, path }: Example): boolean => {
  const parts = path.split('/');
  const named = `/api${contract.path}`.split('/');
  return (
    contract.method === method &&
    parts.length === named.length &&
    named.every((part, at) =>
      part.startsWith(':') ? /^[0-9a-f-]{36}$/.test(parts[at] ?? '') : part === parts[at],
    )
  );
};

it('knows which changes need no personal data, so nobody makes a client that is refused everything', () => {
  const changes = open.filter(clientChange);
  const internal = clientChangePermissions.filter((id) =>
    changes.some((route) => route.permission === id && clientReach(route) === 'internal'),
  );
  expect(internal).toEqual(changesWithoutPersonalData);
});

describe('the guide to changes through the API', () => {
  it('has an example of every change a client may make', () => {
    const missing = open
      .filter(clientChange)
      .filter((contract) => !examples.some((example) => matches(contract, example)))
      .map(({ method, path }) => `${method} ${path}`);
    expect(missing).toEqual([]);
  });

  it('shows only routes a client may call, each with a body its contract takes and a key where one is needed', () => {
    expect(examples.length).toBeGreaterThan(0);
    for (const example of examples) {
      const name = `${example.method} ${example.path}`;
      const contract = open.find((candidate) => matches(candidate, example));
      expect(contract, name).toBeDefined();
      if (contract === undefined || !('body' in contract)) continue;
      const parsed = (contract.body as z.ZodType).safeParse(example.body);
      expect(parsed.error?.issues ?? [], name).toEqual([]);
      expect(example.keyed, name).toBe(clientChange(contract));
    }
  });
});
