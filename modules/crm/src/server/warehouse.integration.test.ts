// SPDX-License-Identifier: AGPL-3.0-or-later
//
// CRM's warehouse contribution (#370), against the test database: one
// tenant's rows and no other's, read alike by a report and by a feed, with
// an organisation by its id and a person by nothing but the word.

import { beforeAll, describe, expect, it } from 'vitest';

import {
  addCrmParts,
  listRow,
  mergeRow,
  noteRow,
  SUMMARY,
  type CrmParts,
} from '../../../../packages/db/test/crm/fixtures.ts';
import { addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import { readAsFeed, readAsReport } from '../../../../packages/db/test/warehouse.ts';
import { crmWarehouse } from './warehouse.ts';

interface Fixture extends CrmParts {
  readonly tenant: TestTenant;
  readonly list: string;
  readonly merged: string;
}

async function addFixture(): Promise<Fixture> {
  const tenant = await createTestTenant();
  return asMigratorIn(tenant.id, async (client) => {
    const parts = await addCrmParts(client, tenant);
    const { member, person, organisation } = parts;
    const merged = await addPerson(client, tenant);
    const list = await insertRow(client, 'crm.list', listRow(tenant, member));
    for (const party of [person, organisation]) {
      await insertRow(client, 'crm.list_member', {
        tenant_id: tenant.id,
        list_id: list,
        party_id: party,
        added_by: member,
      });
      await insertRow(client, 'crm.interaction', noteRow(tenant, party, member));
    }
    const kind = await insertRow(client, 'crm.relationship_kind', {
      tenant_id: tenant.id,
      label: 'Synthetic adviser',
      from_kind: 'person',
      created_by: member,
      updated_by: member,
    });
    await insertRow(client, 'crm.relationship', {
      tenant_id: tenant.id,
      kind: 'custom',
      custom_kind_id: kind,
      from_party_id: person,
      from_kind: 'person',
      to_party_id: organisation,
      starts_on: '2026-04-01',
      created_by: member,
      updated_by: member,
    });
    await insertRow(client, 'crm.merge_record', mergeRow(tenant, merged, person, member));
    return { ...parts, tenant, list, merged };
  });
}

let a: Fixture;
let b: Fixture;

beforeAll(async () => {
  [a, b] = await Promise.all([addFixture(), addFixture()]);
}, 60_000);

describe('crmWarehouse', { timeout: 60_000 }, () => {
  it("reads the tenant's own CRM, naming organisations by id and no person at all", async () => {
    const rows = await readAsReport(crmWarehouse, a.tenant.id);

    expect(rows['crm_list']).toEqual([
      { id: a.list, archived_at: null, created_at: expect.any(String) as string },
    ]);
    const by = (kind: string, table: string) =>
      rows[table]?.find((row) => row['party_kind'] === kind);
    for (const table of ['crm_list_member', 'crm_interaction']) {
      expect(rows[table], table).toHaveLength(2);
      expect(by('organisation', table)).toMatchObject({ organisation_id: a.organisation });
      expect(by('person', table)).toMatchObject({ organisation_id: null });
    }
    expect(by('organisation', 'crm_interaction')).toMatchObject({
      kind: 'call',
      recorded_in: 'crm',
      occurred_at: '2026-11-02T10:00:00.000Z',
    });
    expect(rows['crm_relationship']).toEqual([
      expect.objectContaining({
        kind: 'custom',
        kind_label: 'Synthetic adviser',
        from_kind: 'person',
        from_organisation_id: null,
        to_kind: 'organisation',
        to_organisation_id: a.organisation,
        starts_on: '2026-04-01',
        ends_on: null,
      }),
    ]);
    expect(rows['crm_merge']).toEqual([
      expect.objectContaining({ party_kind: 'person', action: 'merge' }),
    ]);

    const text = JSON.stringify(rows);
    for (const kept of [SUMMARY, 'Synthetic list', a.person, a.merged, a.member]) {
      expect(text).not.toContain(kept);
    }
    for (const theirs of [b.list, b.organisation, b.person]) expect(text).not.toContain(theirs);
  });

  it('reads the same as app_warehouse, which a feed runs as', async () => {
    expect(await readAsFeed(crmWarehouse, a.tenant.id)).toEqual(
      await readAsReport(crmWarehouse, a.tenant.id),
    );
  });
});
