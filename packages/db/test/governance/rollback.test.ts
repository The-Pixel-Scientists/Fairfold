// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0163, 0417, 0471 and 0478 refuse, changing nothing, while any of
// their tables holds a row, even one that row-level security hides from migrator.
// It runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addGovernanceParts, meetingCommentRow, proposalRow, riskRow } from './fixtures.ts';

describe('migration 0163 down', { timeout: 30_000 }, () => {
  it("refuses while governance holds a row, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0163_governance_core', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addGovernanceParts(client, tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0163 cannot be rolled back while governance holds rows',
      );
    });
  });
});

describe('migration 0417 down', { timeout: 30_000 }, () => {
  it("refuses while a register holds a row, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0417_governance_registers', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const { member } = await addGovernanceParts(client, tenant);
      await insertRow(client, 'governance.risk', riskRow(tenant, member));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0417 cannot be rolled back while the registers hold rows',
      );
    });
  });
});

describe('migration 0471 down', { timeout: 30_000 }, () => {
  it("refuses while there is a proposal, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0471_governance_proposals', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addGovernanceParts(client, tenant);
      await insertRow(client, 'governance.proposal', proposalRow(tenant, parts));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0471 cannot be rolled back while there are proposals',
      );
    });
  });
});

describe('migration 0478 down', { timeout: 30_000 }, () => {
  it("refuses while there is a comment on a meeting, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0478_governance_meeting_comments', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      const parts = await addGovernanceParts(client, tenant);
      await insertRow(client, 'governance.meeting_comment', meetingCommentRow(tenant, parts, null));
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0478 cannot be rolled back while there are comments on meetings',
      );
    });
  });
});
