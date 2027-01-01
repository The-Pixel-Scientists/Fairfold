// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0183 and 0184 refuse, changing nothing, while a
// connect table holds a row, even one that row-level security hides from
// migrator. Migration 0453's down leaves every client reading only. Each
// runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addConnectParts, clientRow } from './fixtures.ts';

const downOf = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');

describe('the connect migrations, down', { timeout: 30_000 }, () => {
  it.each([
    ['0184_connect_webhooks', 'Migration 0184 cannot be rolled back while connect holds webhooks'],
    ['0183_connect_clients', 'Migration 0183 cannot be rolled back while connect holds'],
  ])("%s refuses while connect holds a row, even another tenant's", async (folder, message) => {
    const down = await downOf(folder);
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, (client) => addConnectParts(client, tenant));
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(message);
    });
  });

  it('0453 takes away what a client may change, and revokes one left with nothing to read', async () => {
    // The newest goes first, as in any rollback: 0741 keeps keys that 0453's check before it refuses,
    // and 0701's trigger names one of 0453's columns.
    const downs = [
      await downOf('0741_app_saves_unanswered'),
      await downOf('0701_connect_changed_by_people'),
      await downOf('0453_connect_client_changes'),
    ];
    const tenant = await createTestTenant();
    await asRoleIn('migrator', tenant.id, async (client) => {
      const member = await addMember(client, tenant);
      const changing = (permissions: string[]) =>
        insertRow(
          client,
          'connect.api_client',
          clientRow(tenant, member, { permissions, changes_approved_by: member }),
        );
      const both = await changing(['crm.records.read', 'crm.records.manage']);
      const only = await changing(['engage.mailings.read', 'engage.events.manage']);
      for (const down of downs) await client.query(down);
      const { rows } = await client.query<{ id: string; permissions: string[]; live: boolean }>(
        `SELECT id, permissions, revoked_at IS NULL AS live
           FROM connect.api_client WHERE id = ANY ($1)`,
        [[both, only]],
      );
      expect(new Map(rows.map(({ id, ...row }) => [id, row]))).toEqual(
        new Map([
          [both, { permissions: ['crm.records.read'], live: true }],
          [only, { permissions: ['party.records.read'], live: false }],
        ]),
      );
    });
  });
});
