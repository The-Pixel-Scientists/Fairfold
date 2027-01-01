// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The downs of migrations 0420 and 0421 refuse, changing nothing, while a
// profile, a request or a share is kept, even one that row-level security
// hides from migrator. And what the up of 0750 puts right in the copies
// funders already had. Each runs in a transaction that is rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { asMigratorIn, asRoleIn, createTestTenant, insertRow, setTestTenant } from '../tenants.ts';
import {
  addFunderParts,
  addReceivedParts,
  addShareParts,
  receivedDocumentRow,
  shareDocumentRow,
} from './fixtures.ts';

const upOf = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'up.sql'), 'utf8');
const downOf = (folder: string) => readFile(join(MIGRATIONS_FOLDER, folder, 'down.sql'), 'utf8');

describe('the passport downs', { timeout: 30_000 }, () => {
  it("refuse while either side holds a row, even another tenant's", async () => {
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) => {
      await addShareParts(client, tenant);
      await addFunderParts(client, tenant);
    });
    const sharing = await downOf('0421_passport_sharing');
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(sharing)).rejects.toThrow(
        'Migration 0421 cannot be rolled back while profile requests or shares are kept',
      );
    });
    const core = await downOf('0420_passport_core');
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(core)).rejects.toThrow(
        'Migration 0420 cannot be rolled back while an organisation profile is kept',
      );
    });
  });
});

describe('migration 0750', { timeout: 30_000 }, () => {
  it('puts right a copy that says there is no document where no answer was given (#1212)', async () => {
    const [charity, funder, other] = [
      await createTestTenant(),
      await createTestTenant(),
      await createTestTenant(),
    ];
    const sent = await asMigratorIn(charity.id, async (client) => {
      const { share, document } = await addShareParts(client, charity, funder.id);
      const add = (position: number, notHeld: boolean) =>
        insertRow(
          client,
          'passport.share_document',
          shareDocumentRow(charity, share, document, {
            position,
            document_id: null,
            not_held: notHeld,
          }),
        );
      return [await add(0, false), await add(1, true)];
    });
    await asMigratorIn(funder.id, async (client) => {
      const { received } = await addReceivedParts(client, funder);
      for (const [position, source] of sent.entries()) {
        await insertRow(
          client,
          'passport.received_document',
          receivedDocumentRow(funder, received, {
            position,
            title: null,
            expires_on: null,
            approved_on: null,
            not_held: true,
            source_document_id: source,
          }),
        );
      }
    });
    await asRoleIn('migrator', other.id, async (client) => {
      await client.query(await upOf('0750_passport_no_answer'));
      await setTestTenant(client, funder.id);
      const { rows } = await client.query<{ not_held: boolean }>(
        'SELECT not_held FROM passport.received_document ORDER BY position',
      );
      expect(rows.map((row) => row.not_held)).toEqual([false, true]);
    });
  });
});
