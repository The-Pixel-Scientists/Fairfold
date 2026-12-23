// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0425's and 0426's down.sql refuse, changing nothing, while a
// table of theirs holds a row, even one that row-level security hides from
// migrator. Each runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addCandidateParts } from './fixtures.ts';

describe('the people migrations down', { timeout: 30_000 }, () => {
  it.each([
    ['0426_people_candidates', 'Migration 0426 cannot be rolled back while people holds rows'],
    ['0425_people_core', 'Migration 0425 cannot be rolled back while people holds rows'],
  ])("%s refuses while it holds a row, even another tenant's", async (folder, message) => {
    const down = await readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addCandidateParts(client, tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(message);
    });
  });
});
