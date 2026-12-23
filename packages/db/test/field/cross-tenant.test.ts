// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every Field App table (architecture rule 2), and
// each composite foreign key refusing another tenant's phone, packet or
// party, or a phone that is not the member's own.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { insertOutcome } from '../governance/fixtures.ts';
import { addOrganisation } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addFieldParts,
  deviceRow,
  packetRow,
  settingRow,
  submissionRow,
  type FieldParts,
} from './fixtures.ts';

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'field.setting': async (client, tenant) => settingRow(tenant, await addMember(client, tenant)),
  'field.device': async (client, tenant) => deviceRow(tenant, await addMember(client, tenant)),
  'field.packet': async (client, tenant) => packetRow(tenant, await addFieldParts(client, tenant)),
  'field.submission': async (client, tenant) => {
    const parts = await addFieldParts(client, tenant);
    const packet = await insertRow(client, 'field.packet', packetRow(tenant, parts));
    return submissionRow(tenant, parts, packet);
  },
};

describe('field cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('field foreign keys', { timeout: 60_000 }, () => {
  interface Side {
    readonly parts: FieldParts;
    readonly colleague: string;
    readonly packet: string;
    readonly organisation: string;
  }
  let a: TestTenant;
  let own: Side;
  let other: Side;

  beforeAll(async () => {
    const add = (tenant: TestTenant): Promise<Side> =>
      asMigratorIn(tenant.id, async (client) => {
        const parts = await addFieldParts(client, tenant);
        return {
          parts,
          colleague: await addMember(client, tenant),
          packet: await insertRow(client, 'field.packet', packetRow(tenant, parts)),
          organisation: await addOrganisation(client, tenant),
        };
      });
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  });

  it("refuse another tenant's row, and a phone that is not the member's own", async () => {
    const cases: [string, string, Row][] = [
      ['membership', 'field.device', deviceRow(a, other.parts.member)],
      ['phone', 'field.packet', packetRow(a, { ...own.parts, device: other.parts.device })],
      [
        "a colleague's phone",
        'field.packet',
        packetRow(a, { ...own.parts, member: own.colleague }),
      ],
      ['party', 'field.packet', packetRow(a, own.parts, { subject_party_id: other.organisation })],
      ['packet', 'field.submission', submissionRow(a, own.parts, other.packet)],
    ];
    for (const [what, table, row] of cases) {
      expect(await insertOutcome('app_api', a, table, row), `${table}: ${what}`).toBe('23503');
    }
    expect(await insertOutcome('app_api', a, 'field.packet', packetRow(a, own.parts))).toBe('ok');
  });
});
