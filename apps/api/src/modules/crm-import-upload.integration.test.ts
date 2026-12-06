// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Uploading the CSV file a crm import starts from, through the whole API
// against the test database as app_api and the development SeaweedFS and
// clamd (see platform/files/files.integration.test.ts). Only text/csv is
// stored, under crm.imports.run; a retry with the same key answers the same
// file; and the stored file starts an import. Every name is invented.

import { randomUUID } from 'node:crypto';

import { encodeFileNameHeader } from '@pixel-scientists/domain/files';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { withClient } from '../../../../packages/db/test/connect.ts';
import { createTestTenant, type TestTenant } from '../../../../packages/db/test/tenants.ts';
import { switchModule } from '../../test/modules-on.ts';
import { addMember, events, type Member } from '../../test/settings-api.ts';
import { smtpTestSettings, testAuth, testSession } from '../../test/support.ts';
import { buildApp } from '../app.ts';
import { loadConfig, Secret } from '../config.ts';
import { openDatabase, type ApiDatabase } from '../database.ts';
import { createLogger } from '../logger.ts';
import { composeModules } from '../modules.ts';
import { createFileService, loadFileSettings } from '../platform/files/index.ts';

vi.setConfig({ testTimeout: 60_000 });

const settings = {
  crm: { previewSecret: new Secret('a-test-secret-that-is-at-least-32-bytes') },
  marketing: undefined,
  forms: undefined,
  assure: { registryKeys: {}, sanctionsListUrl: undefined },
};
const auth = testAuth();

let api: FastifyInstance;
let database: ApiDatabase;
let tenant: TestTenant;
let manager: Member;
let reviewer: Member;

beforeAll(async () => {
  const { database: databaseSettings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41134',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(databaseSettings, logger);
  const jobs = await database.startJobs(() => undefined);
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    files: createFileService(loadFileSettings(process.env)),
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants, jobs, settings }),
  });
  tenant = await createTestTenant();
  manager = await addMember(tenant, 'console', 'programme_manager');
  reviewer = await addMember(tenant, 'console', 'reviewer');
  await switchModule(tenant, 'crm');
}, 60_000);

afterAll(async () => {
  // A queued parse job left behind would stop migration 0063's rollback test.
  await withClient('migrator', (client) =>
    client.query('DELETE FROM pgboss.job WHERE name = $1 AND data ->> $2 = $3', [
      'crm.import_parse',
      'tenantId',
      tenant.id,
    ]),
  );
  await api.close();
  await database.close();
});

const sessionOf = (member: Member) =>
  auth.as({
    app: 'console',
    session: testSession({
      app: 'console',
      userId: member.userId,
      tenant: member.tenant.id,
      recentAuthAt: new Date(),
    }),
  });

const upload = (member: Member, name: string, bytes: Buffer, key: string = randomUUID()) =>
  api.inject({
    method: 'POST',
    url: '/api/console/crm/import-files',
    headers: {
      ...sessionOf(member),
      'content-type': 'application/octet-stream',
      'file-name': encodeFileNameHeader(name),
      'idempotency-key': key,
    },
    payload: bytes,
  });

const csv = Buffer.from(
  'given_name,family_name,email\r\nAmara,Testfield,amara@example.org\r\n',
  'utf8',
);

describe('POST /console/crm/import-files', () => {
  it('stores a CSV file and answers it, with its upload event', async () => {
    const response = await upload(manager, 'contacts.csv', csv);
    expect(response.statusCode, response.body).toBe(201);
    const file = response.json<{ id: string; type: string; bytes: number; name: string }>();
    expect(file).toMatchObject({ name: 'contacts.csv', type: 'text/csv', bytes: csv.length });

    const uploaded = await events(tenant, 'platform.file.uploaded');
    expect(uploaded.map((event) => event.entity_id)).toContain(file.id);

    const started = await api.inject({
      method: 'POST',
      url: '/api/console/crm/imports',
      headers: { ...sessionOf(manager), 'idempotency-key': randomUUID() },
      payload: {
        fileId: file.id,
        target: 'person',
        headerRow: true,
        mapping: [
          { column: 1, field: 'given_name' },
          { column: 2, field: 'family_name' },
          { column: 3, field: 'email' },
        ],
      },
    });
    expect(started.statusCode, started.body).toBe(202);
  });

  it('answers a retry with the same key with the same file', async () => {
    const key = randomUUID();
    const first = await upload(manager, 'again.csv', csv, key);
    const again = await upload(manager, 'again.csv', csv, key);
    expect(first.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
  });

  it('refuses a file that is not CSV', async () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
    const response = await upload(manager, 'contacts.pdf', pdf);
    expect(response.statusCode, response.body).toBe(400);
  });

  it('refuses a member without the import permission', async () => {
    expect((await upload(reviewer, 'contacts.csv', csv)).statusCode).toBe(403);
  });
});
