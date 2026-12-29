// SPDX-License-Identifier: AGPL-3.0-or-later

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { FastifyInstance } from 'fastify';
import { format, resolveConfig } from 'prettier';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiBasePath } from '@pixel-scientists/domain/api';
import { suiteName } from '@pixel-scientists/domain/platform';

import { buildApp } from './app.ts';
import { createLogger } from './logger.ts';
import { composeModules } from './modules.ts';

// Building the application loads Fastify and its plugins, which is slow on a cold start.
vi.setConfig({ testTimeout: 15_000 });

const COMMITTED = fileURLToPath(new URL('../openapi.json', import.meta.url));

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const publicTenants = {
  tenant: () => Promise.resolve(undefined),
  logo: () => Promise.resolve(undefined),
  portalCss: () => Promise.resolve(undefined),
  rounds: () => Promise.resolve([]),
  roundChecks: () => Promise.resolve([]),
  embedOrigins: () => Promise.resolve([]),
};

/** The application as the API starts it: every module's routes, with no database behind them. */
async function startApp(): Promise<FastifyInstance> {
  app = await buildApp({
    logger: createLogger({ level: 'silent' }),
    checkDatabase: () => Promise.resolve(),
    ...composeModules({ publicTenants }),
  });
  return app;
}

/** The OpenAPI path of a route's `:name` path. */
const documented = (path: string): string => path.replace(/:(\w+)/g, '{$1}');

/** The document as the repository formats JSON, so the committed file passes `pnpm format:check`. */
async function formatted(json: string): Promise<string> {
  const options = await resolveConfig(COMMITTED);
  return format(json, { ...options, filepath: COMMITTED });
}

describe('GET /openapi.json', () => {
  it('serves an OpenAPI 3.1 document that lists every route of every module', async () => {
    const server = await startApp();
    const response = await server.inject({ url: '/openapi.json' });
    const document = response.json<{
      openapi: string;
      info: { title: string; version: string };
      servers: { url: string }[];
      paths: Record<string, Record<string, { servers?: unknown; tags?: string[] }>>;
    }>();

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('application/json');
    expect(document.openapi).toBe('3.1.0');
    expect(document.info.title).toBe(`${suiteName} API`);
    expect(document.servers).toEqual([{ url: apiBasePath }]);

    const { routes } = composeModules({ publicTenants });
    expect(routes.length).toBeGreaterThan(200);
    const missing = routes
      .filter(
        ({ contract }) =>
          document.paths[documented(contract.path)]?.[contract.method.toLowerCase()]?.tags?.[0] ===
          undefined,
      )
      .map(({ contract }) => `${contract.method} ${contract.path}`);
    expect(missing).toEqual([]);
    expect(Object.keys(document.paths)).toContain('/console/programmes');
    // A probe is at the root, not under the API's base path.
    expect(document.paths['/health/ready']?.['get']?.servers).toEqual([{ url: '/' }]);
    expect(document.paths['/console/programmes']?.['get']?.servers).toBeUndefined();
  });

  it('documents a response with no content without a body', async () => {
    const server = await startApp();
    const response = await server.inject({ url: '/openapi.json' });
    const document = response.json<{
      paths: Record<string, Record<string, { responses: Record<string, object> }>>;
    }>();

    expect(
      document.paths['/console/team/invitations/{invitationId}']?.['delete']?.responses['204'],
    ).toEqual({ description: 'No content.' });
  });

  it('matches apps/api/openapi.json, so a change to the API shows in review', async () => {
    const server = await startApp();
    const response = await server.inject({ url: '/openapi.json' });
    // Formatting tens of megabytes takes most of the time this file has, so
    // it waits for a difference. `pnpm format:check` covers the file's layout.
    const committed = await readFile(COMMITTED, 'utf8').catch(() => 'null');
    if (JSON.stringify(JSON.parse(committed)) === JSON.stringify(response.json())) return;

    // To accept an intended change, run `pnpm test:unit -- apps/api -u` and commit the new file.
    await expect(await formatted(response.body)).toMatchFileSnapshot(COMMITTED);
  }, 60_000);
});
