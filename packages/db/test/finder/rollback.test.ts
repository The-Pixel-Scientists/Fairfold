// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0552 and 0553 refuse, changing nothing, while a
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
      ['0553_finder_bids', 'Migration 0553 cannot be rolled back while Bid Manager keeps bids'],
      ['0552_finder_core', 'Migration 0552 cannot be rolled back while Bid Manager keeps funders'],
    ] as const) {
      const down = await downOf(folder);
      await asRoleIn('migrator', other.id, async (client) => {
        await expect(client.query(down)).rejects.toThrow(message);
      });
    }
  });
});
