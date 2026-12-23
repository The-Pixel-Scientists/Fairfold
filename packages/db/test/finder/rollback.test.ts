// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0425 and 0426 refuse, changing nothing, while a
// funder or a bid is kept, even one that row-level security hides from
// migrator. Each runs in a transaction that is rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant } from '../tenants.ts';
import { addBidParts } from './fixtures.ts';

const downOf = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');

describe('the finder downs', { timeout: 30_000 }, () => {
  it("refuse while a bid or a funder is kept, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addBidParts(client, tenant));
    for (const [folder, message] of [
      ['0426_finder_bids', 'Migration 0426 cannot be rolled back while Bid Manager keeps bids'],
      ['0425_finder_core', 'Migration 0425 cannot be rolled back while Bid Manager keeps funders'],
    ] as const) {
      const down = await downOf(folder);
      await asRoleIn('migrator', other.id, async (client) => {
        await expect(client.query(down)).rejects.toThrow(message);
      });
    }
  });
});
