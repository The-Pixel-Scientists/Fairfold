// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The API describes its routes at /openapi.json. On the stack only the proxy
// publishes ports, and it never passes /openapi.json (ADR 0030): it closes the
// connection without an answer. The document itself is committed as
// apps/api/openapi.json, and apps/api/src/openapi.test.ts checks that the API
// serves exactly that file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { request } from '@playwright/test';

import { currentDevNames } from '../../scripts/dev-names.ts';
import { expect, test } from '../../scripts/e2e/fixtures.ts';

const { ports } = currentDevNames();

test.describe('the API’s description of itself', () => {
  test.skip(process.env['TPS_E2E_STACK'] !== '1', 'Runs against the stack: pnpm stack.');

  test('is never served through the proxy', async () => {
    const api = await request.newContext({ baseURL: `http://127.0.0.1:${String(ports.stackApi)}` });
    await expect(api.get('/openapi.json')).rejects.toThrow(/socket hang up/);
    await api.dispose();
  });

  test('lists the console routes in the committed document', () => {
    const { paths } = JSON.parse(
      readFileSync(join(process.cwd(), 'apps/api/openapi.json'), 'utf8'),
    ) as { paths: Record<string, unknown> };
    expect(Object.keys(paths)).toContain('/console/programmes');
  });
});
