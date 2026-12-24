// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The subject access walk over the contributions the modules compose, against
// the test database as app_worker (the role the export job runs as, ADR 0009):
// the whole composed list in one transaction, a person's crm, forms and
// assure rows with the classes the classification map gives them, whether or
// not the module is on for the tenant, and nothing of another tenant. One
// column app_worker cannot read fails every export, so the walk reads each
// column the crm and forms contributions list as app_worker. The platform,
// party and grants contributions are tested in subject-access.integration.test.ts.

import { subjectAccessExportSchema } from '@pixel-scientists/domain/platform/subject-access';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../../packages/db/test/connect.ts';
import { runRow } from '../../../../../packages/db/test/assure/fixtures.ts';
import { noteRow } from '../../../../../packages/db/test/crm/fixtures.ts';
import {
  addFormsParts,
  responseRow,
  type FormsParts,
} from '../../../../../packages/db/test/forms/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { subjectDataContributions } from '../../modules.ts';
import { exportChunks } from './export-file.ts';
import { collectModuleData } from './registry.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly parts: FormsParts;
  readonly note: string;
  readonly run: string;
  readonly response: string;
}

const contributions = subjectDataContributions();

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addFormsParts(client, tenant, { respondents: 'signed_in' });
    return {
      tenant,
      parts,
      note: await insertRow(client, 'crm.interaction', noteRow(tenant, parts.person, parts.member)),
      run: await insertRow(client, 'assure.screening_run', runRow(tenant, parts.person)),
      response: await insertRow(client, 'forms.response', responseRow(tenant, parts)),
    };
  });
}

const collect = (tenant: Fixture, subject: string) =>
  withTenant(db, trustedTenantId(tenant.tenant.id), (tx) =>
    collectModuleData(tx, contributions, [subject]),
  );

const ids = (rows: readonly Record<string, { value: unknown }>[] | undefined, column: string) =>
  (rows ?? []).map((row) => row[column]?.value);

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_worker', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 120_000);

afterAll(async () => {
  await db.destroy();
});

describe('the subject access walk over the composed modules', { timeout: 60_000 }, () => {
  it('reads one contribution for each module that is exported', () => {
    expect(contributions.map(({ module }) => module)).toEqual([
      'party',
      'grants',
      'platform',
      'governance',
      'crm',
      'assure',
      'forms',
      'privacy',
      'finance',
      'engage',
      'connect',
      'funds',
      'volunteers',
      'field',
      'passport',
      'people',
      'membership',
      'cases',
      'finder',
      'dca',
      'fundraising',
    ]);
  });

  it("holds the person's crm, forms and assure rows when the whole composed list runs as app_worker", async () => {
    const data = await collect(a, a.parts.person);

    expect(Object.keys(data).sort()).toEqual([
      'assure',
      'cases',
      'connect',
      'crm',
      'dca',
      'engage',
      'field',
      'finance',
      'finder',
      'forms',
      'fundraising',
      'funds',
      'governance',
      'grants',
      'membership',
      'party',
      'passport',
      'people',
      'platform',
      'privacy',
      'volunteers',
    ]);
    expect(ids(data.assure?.['assure.screening_run'], 'assure.screening_run.id')).toEqual([a.run]);
    expect(ids(data.crm?.['crm.interaction'], 'crm.interaction.id')).toEqual([a.note]);
    expect(ids(data.forms?.['forms.response'], 'forms.response.id')).toEqual([a.response]);
  });

  it('makes a valid export file from them, with the class the map gives each cell', async () => {
    const modules = await collect(a, a.parts.person);
    let text = '';
    for (const chunk of exportChunks(
      {
        tenantId: a.tenant.id,
        subjectPartyId: a.parts.person,
        createdAt: new Date().toISOString(),
      },
      { modules, auditEvents: [] },
    )) {
      text += chunk;
    }

    const file = subjectAccessExportSchema.parse(JSON.parse(text));
    expect(Object.keys(file.modules).sort()).toEqual([
      'assure',
      'cases',
      'connect',
      'crm',
      'dca',
      'engage',
      'field',
      'finance',
      'finder',
      'forms',
      'fundraising',
      'funds',
      'governance',
      'grants',
      'membership',
      'party',
      'passport',
      'people',
      'platform',
      'privacy',
      'volunteers',
    ]);
  });

  it("holds no other tenant's rows, for the person or for a person of another tenant", async () => {
    const own = JSON.stringify(await collect(a, a.parts.person));
    const theirs = await collect(a, b.parts.person);

    for (const id of [b.note, b.run, b.response, b.parts.person]) {
      expect(own).not.toContain(id);
    }
    expect(theirs.assure?.['assure.screening_run']).toEqual([]);
    expect(theirs.crm?.['crm.interaction']).toEqual([]);
    expect(theirs.forms?.['forms.response']).toEqual([]);
  });
});
