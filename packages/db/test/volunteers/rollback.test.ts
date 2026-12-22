// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0405's and 0406's down.sql refuse, changing nothing, while a
// table of theirs holds a row, even one that row-level security hides from
// migrator. Each runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addSettledParts, shiftRow } from './fixtures.ts';

describe('the volunteers migrations down', { timeout: 30_000 }, () => {
  it.each([
    ['0406_volunteers_work', 'Migration 0406 cannot be rolled back while volunteers holds work'],
    ['0405_volunteers_core', 'Migration 0405 cannot be rolled back while volunteers holds rows'],
  ])("%s refuses while it holds a row, even another tenant's", async (folder, message) => {
    const down = await readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addSettledParts(client, tenant);
      await insertRow(client, 'volunteers.shift', shiftRow(tenant, parts));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(message);
    });
  });
});
