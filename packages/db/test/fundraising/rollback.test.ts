// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0446's down.sql refuses, changing nothing, while any fundraising
// table holds a row, and 0505's while a payment service is connected, even one that row-level security hides from migrator.
// It runs in a transaction that is always rolled back.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { MIGRATIONS_FOLDER } from '../../scripts/migrations.ts';
import { addMember, asMigratorIn, asRoleIn, createTestTenant, insertRow } from '../tenants.ts';
import { addAsk, paymentSourceRow, settingsRow } from './fixtures.ts';

describe('migration 0446 down', { timeout: 30_000 }, () => {
  it("refuses while fundraising holds a row, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0446_fundraising_core', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) =>
      addAsk(client, tenant, await addMember(client, tenant, ['programme_manager'])),
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0446 cannot be rolled back while fundraising holds rows',
      );
    });
  });
});

describe('migration 0505 down', { timeout: 30_000 }, () => {
  it("refuses while a payment service is connected, even another tenant's", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0505_fundraising_payments', 'down.sql'),
      'utf8',
    );
    const [tenant, other] = [await createTestTenant(), await createTestTenant()];
    await asMigratorIn(tenant.id, async (client) =>
      insertRow(
        client,
        'fundraising.payment_source',
        paymentSourceRow(tenant, await addMember(client, tenant, ['programme_manager'])),
      ),
    );
    await asRoleIn('migrator', other.id, async (client) => {
      await expect(client.query(down)).rejects.toThrow(
        'Migration 0505 cannot be rolled back while payments, deposits or connections are held',
      );
    });
  });

  it("takes how gifts arrive out of every organisation's settings, which are read strictly", async () => {
    const down = await readFile(
      join(MIGRATIONS_FOLDER, '0505_fundraising_payments', 'down.sql'),
      'utf8',
    );
    const [strip] = /UPDATE fundraising\.settings[^;]*;/.exec(down) ?? [''];
    const tenant = await createTestTenant();
    const words = {
      methods: [
        { key: 'tin', label: 'Tin', archived: false, arrives: 'together' },
        { key: 'cash', label: 'Cash', archived: false },
      ],
    };
    await asMigratorIn(tenant.id, async (client) => {
      const member = await addMember(client, tenant, ['programme_manager']);
      await insertRow(
        client,
        'fundraising.settings',
        settingsRow(tenant, member, { words: JSON.stringify(words) }),
      );
      await client.query(strip);
      const { rows } = await client.query<{ words: unknown }>(
        'SELECT words FROM fundraising.settings',
      );
      expect(rows).toEqual([
        {
          words: {
            methods: words.methods.map(({ key, label, archived }) => ({ key, label, archived })),
          },
        },
      ]);
    });
  });
});
