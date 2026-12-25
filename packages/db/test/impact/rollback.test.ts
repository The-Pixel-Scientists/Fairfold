// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0067's down.sql refuses, changing nothing, while any impact
// table holds a row, even one that row-level security hides from migrator.
// Migration 0150's refuses while any result names an application, and
// otherwise leaves every result as it was, 0445's while one names a
// project, 0470's while one names a form, and 0473's while one names a
// casework service. Each runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addImpactParts, resultRow } from './fixtures.ts';

describe('migration 0067 down', { timeout: 30_000 }, () => {
  it("refuses while impact holds a row, even another tenant's", async () => {
    const down = await readFile(join(MIGRATIONS_FOLDER, '0067_impact_core', 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addImpactParts(client, tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0067 cannot be rolled back while impact holds rows',
      );
    });
  });
});

describe('migration 0150 down', { timeout: 30_000 }, () => {
  it("refuses while a result names an application, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0150_impact_result_application', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addImpactParts(client, tenant);
      await insertRow(
        client,
        'impact.result',
        resultRow(tenant, parts, {
          source: 'monitoring_report',
          application_id: '00000000-0000-4000-8000-000000000150',
        }),
      );
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0150 cannot be rolled back while a result names the application',
      );
    });
  });
});

describe('migration 0445 down', { timeout: 30_000 }, () => {
  it("refuses while a result names a project, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0445_impact_result_project', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addImpactParts(client, tenant);
      await insertRow(
        client,
        'impact.result',
        resultRow(tenant, parts, {
          source: 'project',
          project_id: '00000000-0000-4000-8000-000000000464',
        }),
      );
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0445 cannot be rolled back while a result names the project',
      );
    });
  });
});

describe('migration 0470 down', { timeout: 30_000 }, () => {
  it("refuses while a result names a form, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0470_impact_result_form', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addImpactParts(client, tenant);
      await insertRow(
        client,
        'impact.result',
        resultRow(tenant, parts, {
          source: 'form',
          form_id: '00000000-0000-4000-8000-000000000470',
        }),
      );
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0470 cannot be rolled back while a result names the form',
      );
    });
  });
});

describe('migration 0473 down', { timeout: 30_000 }, () => {
  it("refuses while a result names a casework service, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0473_impact_casework', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addImpactParts(client, tenant);
      await insertRow(
        client,
        'impact.result',
        resultRow(tenant, parts, {
          source: 'casework',
          case_service_id: '00000000-0000-4000-8000-000000000473',
        }),
      );
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0473 cannot be rolled back while a result names the casework service',
      );
    });
  });
});

describe('migration 0479 down', { timeout: 30_000 }, () => {
  it("refuses while an indicator is in another currency, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0479_impact_indicator_currency', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      await client.query("UPDATE app.tenant SET base_currency = 'EUR' WHERE id = $1", [tenant.id]);
      const { indicator } = await addImpactParts(client, tenant);
      await client.query("UPDATE impact.indicator SET unit = 'money' WHERE id = $1", [indicator]);
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow('indicator_in_pounds');
    });
  });
});
