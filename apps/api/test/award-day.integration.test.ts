// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The day an award was made, as the funds, the accounts and the activities
// report are told it: the organisation's own day, not the day in UTC.

import { createDatabase, withTenant } from '@pixel-scientists/db';
import { awardFunding, grantsOwed } from '@pixel-scientists/grants/server';
import { afterAll, expect, it } from 'vitest';

import { trustedTenantId } from '../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../packages/db/test/connect.ts';
import { addSubmission, decisionRow } from '../../../packages/db/test/grants/decision-fixtures.ts';
import { asMigratorIn, createTestTenant, insertRow } from '../../../packages/db/test/tenants.ts';
import { grantsPayments } from '../src/modules/grants-payments.ts';

const settings = databaseSettings('app_api', 1);
const api = createDatabase<unknown>({
  host: settings.host,
  port: settings.port,
  database: settings.database,
  password: settings.password,
  role: 'app_api',
  maxConnections: 1,
  applicationName: 'tps-db-tests',
});

afterAll(() => api.destroy());

it('dates an award released just after midnight in summer by the day where the organisation is', async () => {
  const tenant = await createTestTenant();
  // Half past midnight on 1 April 2026 in London, which is 31 March in UTC.
  const made = await asMigratorIn(tenant.id, async (client) => {
    const submission = await addSubmission(client, tenant);
    const decision = await insertRow(client, 'grants.decision', decisionRow(tenant, submission));
    await client.query(`UPDATE app.tenant SET timezone = 'Europe/London' WHERE id = $1`, [
      tenant.id,
    ]);
    // The database sets the moment of a release itself, so this one is released by hand.
    await client.query('ALTER TABLE grants.decision DISABLE TRIGGER check_decision_change');
    await client.query(
      `UPDATE grants.decision SET released_by = $2, released_at = '2026-03-31T23:30:00Z'
        WHERE id = $1`,
      [decision, submission.manager],
    );
    await client.query('ALTER TABLE grants.decision ENABLE TRIGGER check_decision_change');
    return submission;
  });
  const [award] = await withTenant(api, trustedTenantId(tenant.id), (trx) =>
    awardFunding(trx, grantsPayments, { id: made.application }),
  );
  expect(award?.awardedOn).toBe('2026-04-01');
  // Money to be paid back names the grant with the same day.
  const named = await withTenant(api, trustedTenantId(tenant.id), (trx) =>
    grantsOwed.named(trx, [made.application]),
  );
  expect(named.get(made.application)?.awardedOn).toBe('2026-04-01');
});
