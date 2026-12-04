// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The timeline reads for crm against the test database, as app_worker in a
// tenant's transaction, which is how crm's handler runs them: ids and times
// only, nothing for a draft, nothing for a decision until it is released,
// nothing while grants is switched off, and nothing of another tenant.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import {
  addApplication,
  submit,
} from '../../../../packages/db/test/grants/application-fixtures.ts';
import {
  addReleased,
  addSubmission,
  decisionRow,
  release,
} from '../../../../packages/db/test/grants/decision-fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { Tx } from './programme/tables.ts';
import { grantsTimelineReads } from './timeline-reads.ts';

interface Fixture {
  readonly tenant: TestTenant;
  readonly draft: string;
  readonly submitted: string;
  readonly person: string;
  readonly organisation: string;
  readonly unreleased: string;
  readonly manager: string;
  readonly released: string;
  readonly releasedPerson: string;
  readonly releasedOrganisation: string;
}

let db: ReturnType<typeof createDatabase<unknown>>;
let a: Fixture;
let b: Fixture;

const switchGrants = (tenant: TestTenant, enabled: boolean) =>
  asMigratorIn(tenant.id, (client) =>
    client.query(
      `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
       VALUES ($1, 'grants', $2, 'operator')
       ON CONFLICT (tenant_id, module) DO UPDATE
         SET enabled = EXCLUDED.enabled,
             updated_by = (SELECT id FROM app.membership WHERE tenant_id = $1 LIMIT 1)`,
      [tenant.id, enabled],
    ),
  );

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  await switchGrants(tenant, true);
  return asMigratorIn(tenant.id, async (client) => {
    const draft = await addApplication(client, tenant);
    const submitted = await addApplication(client, tenant);
    await submit(client, submitted.id, submitted.parts.stages[0]);
    const waiting = await addSubmission(client, tenant);
    const unreleased = await insertRow(client, 'grants.decision', decisionRow(tenant, waiting));
    const released = await addReleased(client, tenant);
    return {
      tenant,
      draft: draft.id,
      submitted: submitted.id,
      person: submitted.parts.person,
      organisation: submitted.parts.organisation,
      unreleased,
      manager: waiting.manager,
      released: released.decision,
      releasedPerson: released.parts.person,
      releasedOrganisation: released.parts.organisation,
    };
  });
}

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
}, 60_000);

afterAll(async () => {
  await db.destroy();
});

const inTenant = <T>(tenant: TestTenant, work: (tx: Tx) => Promise<T>) =>
  withTenant(db, trustedTenantId(tenant.id), work);
const application = (tenant: TestTenant, id: string) =>
  inTenant(tenant, (tx) => grantsTimelineReads.application(tx, id));
const decision = (tenant: TestTenant, id: string) =>
  inTenant(tenant, (tx) => grantsTimelineReads.releasedDecision(tx, id));

describe('grantsTimelineReads.application', { timeout: 30_000 }, () => {
  it('returns the organisation, the person who applied and the time it was submitted', async () => {
    const found = await application(a.tenant, a.submitted);
    expect(found).toMatchObject({ organisationId: a.organisation, applicantPersonId: a.person });
    expect(Object.keys(found ?? {}).sort()).toEqual([
      'applicantPersonId',
      'organisationId',
      'submittedAt',
    ]);
    expect(found?.submittedAt).toBeInstanceOf(Date);
  });

  it('returns nothing for a draft, or an application that does not exist', async () => {
    expect(await application(a.tenant, a.draft)).toBeNull();
    expect(await application(a.tenant, randomUUID())).toBeNull();
  });

  it("returns nothing for another tenant's application, even when asked for by id", async () => {
    expect(await application(a.tenant, b.submitted)).toBeNull();
    expect(await application(b.tenant, a.submitted)).toBeNull();
    expect((await application(b.tenant, b.submitted))?.organisationId).toBe(b.organisation);
  });
});

describe('grantsTimelineReads.releasedDecision', { timeout: 30_000 }, () => {
  it('returns the organisation, the applicant it was released to and the release time', async () => {
    const found = await decision(a.tenant, a.released);
    expect(found).toMatchObject({
      organisationId: a.releasedOrganisation,
      recipientPersonId: a.releasedPerson,
    });
    expect(Object.keys(found ?? {}).sort()).toEqual([
      'organisationId',
      'recipientPersonId',
      'releasedAt',
    ]);
    expect(found?.releasedAt).toBeInstanceOf(Date);
  });

  it('never returns a decision that is recorded but not released, and it appears once released', async () => {
    expect(await decision(a.tenant, a.unreleased)).toBeNull();
    await asMigratorIn(a.tenant.id, (client) => release(client, a.unreleased, a.manager));
    expect(await decision(a.tenant, a.unreleased)).not.toBeNull();
  });

  it('returns nothing for an id that does not exist', async () => {
    expect(await decision(a.tenant, randomUUID())).toBeNull();
  });

  it("returns nothing for another tenant's decision, even when asked for by id", async () => {
    expect(await decision(a.tenant, b.released)).toBeNull();
    expect(await decision(b.tenant, a.released)).toBeNull();
    expect(await decision(b.tenant, b.released)).not.toBeNull();
  });
});

describe('grantsTimelineReads while grants is off', { timeout: 30_000 }, () => {
  it('returns nothing for either read, and again once switched on', async () => {
    const bare = await createTestTenant();
    expect(await application(bare, a.submitted)).toBeNull();
    await switchGrants(a.tenant, false);
    expect(await application(a.tenant, a.submitted)).toBeNull();
    expect(await decision(a.tenant, a.released)).toBeNull();
    await switchGrants(a.tenant, true);
    expect(await application(a.tenant, a.submitted)).not.toBeNull();
    expect(await decision(a.tenant, a.released)).not.toBeNull();
  });
});
