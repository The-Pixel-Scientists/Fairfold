// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0553 and 0554 refuse, changing nothing, while a
// profile, a request or a share is kept, even one that row-level security
// hides from migrator. Each runs in a transaction that is rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addFunderParts, addShareParts } from './fixtures.ts';

const downOf = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');

describe('the passport downs', { timeout: 30_000 }, () => {
  it("refuse while either side holds a row, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      await addShareParts(client, tenant);
      await addFunderParts(client, tenant);
    });
    const sharing = await downOf('0554_passport_sharing');
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(sharing)).rejects.toThrow(
        'Migration 0554 cannot be rolled back while profile requests or shares are kept',
      );
    });
    const core = await downOf('0553_passport_core');
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(core)).rejects.toThrow(
        'Migration 0553 cannot be rolled back while an organisation profile is kept',
      );
    });
  });
});
