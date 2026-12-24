// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Bringing data in (migration 0454, ADR 0067): the systems a funder names
// and the matchings it keeps. Both belong to one tenant, a name is used once
// whatever its case, and a system in use stays.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial } from '../cross-tenant.ts';
import { addCrmParts, insertOutcome, type CrmParts } from '../crm/fixtures.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';

let tenant: TestTenant;
let parts: CrmParts;
beforeAll(async () => {
  tenant = await createTestTenant();
  parts = await asMigratorIn(tenant.id, (client) => addCrmParts(client, tenant));
}, 60_000);

const sourceRow = (on: TestTenant, member: string, name: string) => ({
  tenant_id: on.id,
  name,
  created_by: member,
  updated_by: member,
});
const matchingRow = (on: TestTenant, member: string, change: Record<string, unknown> = {}) => ({
  ...sourceRow(on, member, 'Weekly file'),
  kind: 'people',
  columns: JSON.stringify([{ field: 'email', heading: 'E-mail' }]),
  ...change,
});

describe('bringing data in', { timeout: 60_000 }, () => {
  it('keeps each tenant to its own systems and matchings', async () => {
    await expectCrossTenantDenial('app.import_source', async (client, on) =>
      sourceRow(on, (await addCrmParts(client, on)).member, 'A system'),
    );
    await expectCrossTenantDenial('app.import_matching', async (client, on) =>
      matchingRow(on, (await addCrmParts(client, on)).member),
    );
  });

  it('uses a name once, whatever its case, and a matching once for each kind', async () => {
    const source = (name: string) =>
      insertOutcome('app_api', tenant, 'app.import_source', sourceRow(tenant, parts.member, name));
    expect(await source('Old database')).toBe('ok');
    await asMigratorIn(tenant.id, async (client) => {
      await insertRow(client, 'app.import_source', sourceRow(tenant, parts.member, 'Old database'));
      await insertRow(client, 'app.import_matching', matchingRow(tenant, parts.member));
    });
    expect(await source('old DATABASE')).toBe('23505');
    expect(await source(' Padded')).toBe('23514');
    expect(await source('')).toBe('23514');
    const matching = (change: Record<string, unknown>) =>
      insertOutcome(
        'app_api',
        tenant,
        'app.import_matching',
        matchingRow(tenant, parts.member, change),
      );
    expect(await matching({ name: 'WEEKLY file' })).toBe('23505');
    expect(await matching({ kind: 'organisations' })).toBe('ok');
    expect(await matching({ kind: 'payments', columns: '[]' })).toBe('23514');
    expect(await matching({ kind: 'payments', dates: 'any' })).toBe('23514');
  });

  it('keeps a system that a matching uses, and refuses one from another tenant', async () => {
    const other = await createTestTenant();
    const add = (on: TestTenant, member: string) =>
      asMigratorIn(on.id, (client) =>
        insertRow(client, 'app.import_source', sourceRow(on, member, 'In use')),
      );
    const used = await add(tenant, parts.member);
    const theirs = await add(
      other,
      (await asMigratorIn(other.id, (client) => addCrmParts(client, other))).member,
    );
    const matching = (source: string) =>
      insertOutcome(
        'app_api',
        tenant,
        'app.import_matching',
        matchingRow(tenant, parts.member, { name: 'From a system', source_id: source }),
      );
    expect(await matching(theirs)).toBe('23503');
    expect(await matching(used)).toBe('ok');
    await asMigratorIn(tenant.id, (client) =>
      insertRow(
        client,
        'app.import_matching',
        matchingRow(tenant, parts.member, { name: 'From a system', source_id: used }),
      ),
    );
    const remove = await asRoleIn('app_api', tenant.id, (client) =>
      outcome(client, 'DELETE FROM app.import_source WHERE id = $1', [used]),
    );
    expect(remove).toBe('23503');
  });

  it('are out of the worker’s reach', async () => {
    for (const table of ['app.import_source', 'app.import_matching']) {
      const code = await asRoleIn('app_worker', tenant.id, (client) =>
        outcome(client, `SELECT FROM ${table}`, []),
      );
      expect(code, table).toBe('42501');
    }
  });
});
