// SPDX-License-Identifier: AGPL-3.0-or-later
//
// app.list_download (migration 0242): denied across tenants, and changed or
// removed by no app role, because each row is evidence of a list taken out of
// the console as CSV.

import { beforeAll, describe, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { expectEveryRoleRefused } from '../notes/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../tenants.ts';

const downloadRow = (tenant: TestTenant, member: string) => ({
  tenant_id: tenant.id,
  list: 'progress_reports',
  row_count: 12,
  filters: ['state=late'],
  searched: false,
  created_by: member,
});

let tenant: TestTenant;
let member: string;

beforeAll(async () => {
  tenant = await createTestTenant();
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
}, 60_000);

describe('app.list_download', { timeout: 30_000 }, () => {
  it('is denied across tenants', () =>
    expectCrossTenantDenial('app.list_download', async (client, row) =>
      downloadRow(row, await addMember(client, row)),
    ));

  it('is changed and deleted by no app role', async () => {
    const id = await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.list_download', downloadRow(tenant, member)),
    );
    await expectEveryRoleRefused(
      tenant,
      'UPDATE app.list_download SET row_count = row_count + 1 WHERE id = $1',
      [id],
    );
    await expectEveryRoleRefused(tenant, 'DELETE FROM app.list_download WHERE id = $1', [id]);
  });
});
