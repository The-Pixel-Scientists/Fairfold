// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0440 and 0560 refuse, changing nothing, while a
// workspace keeps anything on the Funding Map, even a row that row-level security
// hides from migrator. It runs in a transaction that is rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addOrganisation } from '../party/fixtures.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addGapParts, matchRow } from './fixtures.ts';

describe('the down of 0440', { timeout: 30_000 }, () => {
  it("refuses while a theme or a gap is kept, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addGapParts(client, tenant));
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0440_atlas_workspace', 'down.sql'),
      'utf8',
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0440 cannot be rolled back while Funding Map themes, gaps or settings are kept',
      );
    });
  });
});

describe('the down of 0560', { timeout: 30_000 }, () => {
  it("refuses while an answer about a recipient is kept, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) =>
      insertRow(
        client,
        'atlas.recipient_match',
        matchRow(tenant, await addMember(client, tenant), await addOrganisation(client, tenant)),
      ),
    );
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0560_atlas_recipient_match', 'down.sql'),
      'utf8',
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0560 cannot be rolled back while anyone has said',
      );
    });
  });
});
