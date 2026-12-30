// SPDX-License-Identifier: AGPL-3.0-or-later

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { routesChecked } from './routes-checked.ts';

const api = resolve(import.meta.dirname, '../packages/domain/src/api');
const flag = join(api, 'routes-checked.ts');

/** A module that defines one route, with this summary: an empty one breaks a rule. */
const contract = (summary: string) => `
import { defineRoute } from '${join(api, 'route.ts').replaceAll('\\', '/')}';
export const route = defineRoute({
  method: 'GET',
  path: '/public/example',
  audience: 'public',
  module: 'platform',
  permission: null,
  scope: null,
  summary: ${JSON.stringify(summary)},
  responses: { 204: null },
});
`;

describe('the check of an app’s routes while it is built', () => {
  let folder = '';
  beforeAll(() => {
    folder = mkdtempSync(join(import.meta.dirname, '.routes-checked-'));
    writeFileSync(join(folder, 'good.ts'), contract('An example.'));
    writeFileSync(join(folder, 'bad.ts'), contract(''));
  });
  afterAll(() => {
    rmSync(folder, { recursive: true });
  });

  it('says in the app that its routes are checked, and changes no other module', async () => {
    const plugin = routesChecked();
    expect(await plugin.load(flag)).toEqual({
      code: 'export const ROUTES_CHECKED = true;',
      moduleType: 'js',
    });
    expect(await plugin.load(join(api, 'route.ts'))).toBeNull();
  });

  it('passes a build whose routes keep the rules', async () => {
    const plugin = routesChecked();
    await plugin.load(flag);
    plugin.transform(contract('An example.'), join(folder, 'good.ts'));
    await expect(plugin.buildEnd()).resolves.toBeUndefined();
  });

  it('stops a build with a route that breaks a rule', async () => {
    const plugin = routesChecked();
    await plugin.load(flag);
    plugin.transform(contract(''), join(folder, 'bad.ts'));
    await expect(plugin.buildEnd()).rejects.toThrow('The route needs a summary.');
  });

  it('stops a build it found nothing to check in, or whose flag it never saw', async () => {
    const plugin = routesChecked();
    await expect(plugin.buildEnd()).rejects.toThrow('does not hold');
    await plugin.load(flag);
    await expect(plugin.buildEnd()).rejects.toThrow('no route contract');
  });
});
