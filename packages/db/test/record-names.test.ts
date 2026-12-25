// SPDX-License-Identifier: AGPL-3.0-or-later
//
// recordNames() against the test database, as the worker, which makes a
// subject access export: what an id stands for, for the tenant's own records
// and only where the name is not personal.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase, recordNames, withTenant, type Kysely } from '../src/index.ts';
import { trustedTenantId } from '../src/tenant-context.ts';
import { connectionSettings } from './connect.ts';
import { addOrganisation } from './party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from './tenants.ts';
import { roleRow } from './volunteers/fixtures.ts';

let worker: Kysely<unknown>;
let tenant: TestTenant;
let other: TestTenant;
let member: string;

beforeAll(async () => {
  const { host, port, database, password } = connectionSettings('app_worker');
  worker = createDatabase<unknown>({
    host,
    port,
    database,
    password,
    role: 'app_worker',
    maxConnections: 1,
    applicationName: 'tps-db-tests',
  });
  [tenant, other] = await Promise.all([createTestTenant(), createTestTenant()]);
  member = await asMigratorIn(tenant.id, (client) => addMember(client, tenant));
});

afterAll(() => worker.destroy());

const namesIn = (owner: TestTenant, wanted: Record<string, string[]>) =>
  withTenant(worker, trustedTenantId(owner.id), (trx) =>
    recordNames(trx, new Map(Object.entries(wanted).map(([field, ids]) => [field, new Set(ids)]))),
  );

/** A volunteering role of the tenant's, by its title. */
const role = (title: string) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'volunteers.role', roleRow(tenant, member, { title })),
  );

const organisation = (owner: TestTenant, name: string) =>
  asMigratorIn(owner.id, (client) => addOrganisation(client, owner, { name }));

describe('recordNames', () => {
  it('names a record by the column it is known by, wherever a foreign key points at it', async () => {
    const [shop, van] = [await role('Shop assistant'), await role('Van driver')];
    const names = await namesIn(tenant, {
      'volunteers.involvement.role_id': [shop, van, randomUUID()],
      'volunteers.hours.role_id': [van],
    });
    expect(names.get('volunteers.involvement.role_id')).toEqual(
      new Map([
        [shop, 'Shop assistant'],
        [van, 'Van driver'],
      ]),
    );
    expect(names.get('volunteers.hours.role_id')?.get(van)).toBe('Van driver');
  });

  it("names a party that is an organisation, and never another tenant's record", async () => {
    const ours = await organisation(tenant, 'Example Trust');
    const theirs = await organisation(other, 'Somebody Else');
    const field = 'crm.relationship.to_party_id';
    const names = await namesIn(tenant, { [field]: [ours, theirs] });
    expect(names.get(field)).toEqual(new Map([[ours, 'Example Trust']]));
  });

  it('gives no name to a person, a member of staff or a column that points at nothing', async () => {
    const names = await namesIn(tenant, {
      'volunteers.volunteer.person_id': [randomUUID()],
      'volunteers.role.created_by': [member],
      'party.person.id': [randomUUID()],
      'no.such.column': [randomUUID()],
    });
    expect(names).toEqual(new Map());
  });
});
