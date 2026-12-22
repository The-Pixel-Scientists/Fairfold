// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The down of migration 0557 refuses, changing nothing, while a workspace
// keeps anything on the Funding Map, even a row that row-level security
// hides from migrator. It runs in a transaction that is rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addGapParts } from './fixtures.ts';

describe('the down of 0557', { timeout: 30_000 }, () => {
  it("refuses while a theme or a gap is kept, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addGapParts(client, tenant));
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0557_atlas_workspace', 'down.sql'),
      'utf8',
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0557 cannot be rolled back while Funding Map themes, gaps or settings are kept',
      );
    });
  });
});
