// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0183 and 0184 refuse, changing nothing, while a
// connect table holds a row, even one that row-level security hides from
// migrator. Each runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addConnectParts } from './fixtures.ts';

describe('the connect migrations, down', { timeout: 30_000 }, () => {
  it.each([
    ['0184_connect_webhooks', 'Migration 0184 cannot be rolled back while connect holds webhooks'],
    ['0183_connect_clients', 'Migration 0183 cannot be rolled back while connect holds'],
  ])("%s refuses while connect holds a row, even another tenant's", async (folder, message) => {
    const down = await readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addConnectParts(client, tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(message);
    });
  });
});
