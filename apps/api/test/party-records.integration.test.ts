// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The staff routes that change party records, through the whole API against
// the test database as app_api: the permission, another tenant's record, a
// retried identifier with the same key, and the value history read. The
// handlers' own rules are tested with party (records.integration.test.ts).
// Every name is invented.

import { randomUUID } from 'node:crypto';

import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { addOrganisation } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import { buildApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { openDatabase, type ApiDatabase } from '../src/database.ts';
import { createLogger } from '../src/logger.ts';
import { composeModules } from '../src/modules.ts';
import { addMember, events, type Member } from './settings-api.ts';
import { expectLooksMissing, smtpTestSettings, testAuth, testSession } from './support.ts';

const auth = testAuth();

let api: FastifyInstance;
let database: ApiDatabase;
let a: TestTenant;
let b: TestTenant;
let managerA: Member;
let reviewerA: Member;
let organisationA: string;
let organisationB: string;

beforeAll(async () => {
  const { database: settings } = loadConfig({
    ...process.env,
    ...smtpTestSettings,
    TPS_API_PORT: '41135',
    TPS_DB_NAME: process.env['TPS_TEST_DB_NAME'],
  });
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(settings, logger);
  api = await buildApp({
    logger,
    checkDatabase: () => database.check(),
    inTenant: database.inTenant,
    auth: auth.module,
    ...composeModules({ publicTenants: database.publicTenants }),
  });
  [a, b] = await Promise.all([createTestTenant(), createTestTenant()]);
  managerA = await addMember(a, 'console', 'programme_manager');
  reviewerA = await addMember(a, 'console', 'reviewer');
  organisationA = await asMigratorIn(a.id, (client) => addOrganisation(client, a));
  organisationB = await asMigratorIn(b.id, (client) => addOrganisation(client, b));
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

const send = (member: Member, method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
  api.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...(method === 'POST' ? { 'idempotency-key': randomUUID() } : {}),
      ...auth.as({
        app: 'console',
        session: testSession({ app: 'console', userId: member.userId, tenant: member.tenant.id }),
      }),
    },
    ...(payload === undefined ? {} : { payload }),
  });

const details = {
  name: 'Quayside Allotment Society',
  legalForm: 'unincorporated_group',
  registeredAddress: {
    line1: '3 Canal Walk',
    town: 'Northfield',
    postcode: 'NF1 4AB',
    countryCode: 'GB',
  },
  website: 'https://quayside.example.org',
};

describe('PUT /console/organisations/:organisationId', () => {
  it('changes the details for a member who manages records, and keeps their history', async () => {
    const changed = await send(managerA, 'PUT', `/console/organisations/${organisationA}`, details);
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({ name: 'Quayside Allotment Society' });

    const updated = await events(a, 'party.organisation.updated');
    expect(updated.map((event) => event.entity_id)).toContain(organisationA);
    expect(JSON.stringify(updated)).not.toContain('Quayside');

    const history = await send(managerA, 'GET', `/console/organisations/${organisationA}/history`);
    expect(history.statusCode, history.body).toBe(200);
  });

  it('answers another tenant’s record as a missing one, and refuses a member without the permission', async () => {
    expectLooksMissing(
      await send(managerA, 'PUT', `/console/organisations/${organisationB}`, details),
      await send(managerA, 'PUT', `/console/organisations/${randomUUID()}`, details),
    );
    expect(
      (await send(reviewerA, 'PUT', `/console/organisations/${organisationA}`, details)).statusCode,
    ).toBe(403);
  });
});

describe('POST /console/organisations/:organisationId/identifiers', () => {
  it('adds an identifier, and answers a retry with the same key with it', async () => {
    const key = randomUUID();
    const add = () =>
      api.inject({
        method: 'POST',
        url: `/api/console/organisations/${organisationA}/identifiers`,
        headers: {
          'idempotency-key': key,
          ...auth.as({
            app: 'console',
            session: testSession({ app: 'console', userId: managerA.userId, tenant: a.id }),
          }),
        },
        payload: { scheme: 'GB-CHC', identifier: '1000002' },
      });
    const first = await add();
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json()).toMatchObject({ scheme: 'GB-CHC', identifier: '1000002' });
    const again = await add();
    expect(again.statusCode).toBe(201);
    expect(again.json()).toEqual(first.json());
  });
});
