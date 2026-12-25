// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Party's duplicate check and staff create for records that do not exist yet,
// against the test database as app_api, each call in its own tenant
// transaction. Names, emails and identifier values are invented. The check
// as app_worker needs `address_postcode` and `verified_at` readable by that
// role, which the parse job's wiring depends on.

import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDatabase } from '../../../../packages/db/src/database.ts';
import { trustedTenantId, withTenant } from '../../../../packages/db/src/tenant-context.ts';
import { databaseSettings } from '../../../../packages/db/test/connect.ts';
import { addOrganisation, addPerson } from '../../../../packages/db/test/party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../packages/db/test/tenants.ts';
import type { NewParty, OrganisationInput, StaffPersonInput } from '../contracts/index.ts';
import { partyNewRecords } from './new-records.ts';
import type { Tx } from './tables.ts';

let db: ReturnType<typeof createDatabase<unknown>>;
let a: TestTenant;
let b: TestTenant;
let manager: string;
let reviewer: string;
let suspended: string;
let managerB: string;

const forbidden = new Error('Forbidden.');
const invalid = new Error('Invalid.');
const records = partyNewRecords({ forbidden: () => forbidden, invalid: () => invalid });

const inTenant = <T>(tenant: TestTenant, work: (tx: Tx) => Promise<T>): Promise<T> =>
  withTenant(db, trustedTenantId(tenant.id), work);

const organisation = (change: Partial<OrganisationInput> = {}): NewParty => ({
  kind: 'organisation',
  input: {
    name: 'Brightside Allotment Society',
    legalForm: 'community_benefit_society',
    identifiers: [{ scheme: 'GB-CHC', identifier: '1000031' }],
    registeredAddress: {
      line1: '1 High Street',
      town: 'Brightside',
      postcode: 'br1 4tt',
      countryCode: 'GB',
    },
    ...change,
  },
});

const person = (change: Partial<StaffPersonInput> = {}): NewParty => ({
  kind: 'person',
  input: { givenName: 'Ada', familyName: 'Lovelace', email: 'Ada@Example.test', ...change },
});

/** Row counts of the party tables that a check must leave as they were. */
const counts = (tenant: TestTenant) =>
  asMigratorIn(tenant.id, async (client) => {
    const { rows } = await client.query<{ n: string }>(
      `SELECT (SELECT count(*) FROM party.party) + (SELECT count(*) FROM party.relationship)
            + (SELECT count(*) FROM party.consent) + (SELECT count(*) FROM party.suppression) AS n`,
    );
    return rows[0]?.n;
  });

beforeAll(async () => {
  const { host, port, database, password } = databaseSettings('app_api', 4);
  db = createDatabase({
    host,
    port,
    database,
    password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b] = await Promise.all([createTestTenant(), createTestTenant()]);
  [manager, reviewer, suspended] = await asMigratorIn(a.id, async (client) => [
    await addMember(client, a, ['programme_manager']),
    await addMember(client, a, ['reviewer']),
    await addMember(client, a, ['programme_manager']),
  ]);
  await asMigratorIn(a.id, (client) =>
    client.query("UPDATE app.membership SET status = 'suspended' WHERE id = $1", [suspended]),
  );
  managerB = await asMigratorIn(b.id, (client) => addMember(client, b, ['programme_manager']));
}, 60_000);

afterAll(async () => {
  await db.destroy();
});

describe('partyNewRecords.duplicates', { timeout: 30_000 }, () => {
  const check = (tenant: TestTenant, party: NewParty) =>
    inTenant(tenant, (tx) => records.duplicates(tx, party));

  it('ranks an organisation by identifier, then name and postcode, then name, and stores nothing', async () => {
    const [verifiedMatch, claimedMatch, nameMatch, gone] = await asMigratorIn(
      a.id,
      async (client) => [
        await addOrganisation(client, a, { name: 'Unrelated Name One' }),
        await addOrganisation(client, a, { name: 'Unrelated Name Two' }),
        await addOrganisation(client, a, {
          name: 'Brightside Allotment Society',
          address_postcode: 'BR9 9ZZ',
        }),
        await addOrganisation(client, a, { name: 'Brightside Allotment Society' }),
      ],
    );
    const plant = (org: string, scheme: string, value: string, verifier?: string) =>
      asMigratorIn(a.id, async (client) => {
        const id = await insertRow(client, 'party.organisation_identifier', {
          tenant_id: a.id,
          organisation_id: org,
          scheme,
          identifier: value,
        });
        if (verifier !== undefined) {
          await client.query(
            'UPDATE party.organisation_identifier SET verified_by = $1 WHERE id = $2',
            [verifier, id],
          );
        }
      });
    await plant(verifiedMatch, 'GB-CHC', '1000031', manager);
    await plant(claimedMatch, 'GB-COH', '01000032');
    await asMigratorIn(a.id, (client) =>
      client.query("UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1", [
        gone,
        nameMatch,
      ]),
    );
    const before = await counts(a);

    const found = await check(
      a,
      organisation({
        identifiers: [
          { scheme: 'GB-CHC', identifier: '1000031' },
          { scheme: 'GB-COH', identifier: '01000032' },
        ],
      }),
    );

    expect(found).toEqual([
      { partyId: verifiedMatch, signals: ['verified_identifier'] },
      { partyId: claimedMatch, signals: ['claimed_identifier'] },
      { partyId: nameMatch, signals: ['name'] },
    ]);
    expect(await counts(a)).toBe(before);
  });

  it('finds a person by their email address, however it is typed, and leaves out a merged person', async () => {
    const [same, gone, other] = await asMigratorIn(a.id, async (client) => [
      await addPerson(client, a, { email: 'ada@example.test' }),
      await addPerson(client, a, { email: 'ada@example.test' }),
      await addPerson(client, a, { email: 'grace@example.test' }),
    ]);
    await asMigratorIn(a.id, (client) =>
      client.query("UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1", [
        gone,
        same,
      ]),
    );
    const found = await check(a, person());
    expect(found.map(({ partyId }) => partyId)).toEqual([same]);
    expect(found[0]?.signals).toEqual(['email']);
    expect(found.map(({ partyId }) => partyId)).not.toContain(other);
  });

  it("never finds another tenant's record", async () => {
    await asMigratorIn(b.id, async (client) => {
      await addPerson(client, b, { email: 'ada.b@example.test' });
      await addOrganisation(client, b, { name: 'Quayside Bakery Collective' });
    });
    const bakery = organisation({ name: 'Quayside Bakery Collective', identifiers: [] });
    expect(await check(a, person({ email: 'ada.b@example.test' }))).toEqual([]);
    expect(await check(b, person({ email: 'ada.b@example.test' }))).toHaveLength(1);
    expect(await check(a, bakery)).toEqual([]);
    expect(await check(b, bakery)).toHaveLength(1);
  });

  it('compares names where one of the two has no email address, and only then', async () => {
    const mark = randomUUID().slice(0, 8);
    const [without, withOne] = await asMigratorIn(a.id, async (client) => [
      await addPerson(client, a, { given_name: 'Edna', family_name: mark, email: null }),
      await addPerson(client, a, {
        given_name: 'Edna',
        family_name: mark,
        email: `${mark}@example.test`,
      }),
    ]);
    const edna = (email: string | null) =>
      check(a, person({ givenName: 'edna', familyName: mark, email }));
    expect(await edna('another@example.test')).toEqual([{ partyId: without, signals: ['name'] }]);
    const both = await edna(null);
    expect(both.map(({ partyId }) => partyId).toSorted()).toEqual([without, withOne].toSorted());
    expect(both.every(({ signals }) => signals.join() === 'name')).toBe(true);
  });

  it('refuses a record that does not match party’s schema, with no value in the error', async () => {
    await expect(check(a, person({ email: 'not an address' }))).rejects.toBe(invalid);
    await expect(check(a, organisation({ name: '' }))).rejects.toBe(invalid);
  });
});

describe('partyNewRecords.create', { timeout: 30_000 }, () => {
  const create = (tenant: TestTenant, party: NewParty, by: string) =>
    inTenant(tenant, (tx) => records.create(tx, party, { membershipId: by }));

  const row = (tenant: TestTenant, text: string, id: string) =>
    asMigratorIn(
      tenant.id,
      async (client) => (await client.query<Record<string, unknown>>(text, [id])).rows,
    );

  it('creates an organisation as staff’s own, with identifiers unverified and no contact', async () => {
    const id = await create(a, organisation(), manager);

    expect(
      await row(
        a,
        'SELECT kind, status, created_by, updated_by FROM party.party WHERE id = $1',
        id,
      ),
    ).toEqual([
      { kind: 'organisation', status: 'active', created_by: manager, updated_by: manager },
    ]);
    expect(
      await row(
        a,
        'SELECT name, legal_form, address_postcode, created_by FROM party.organisation WHERE id = $1',
        id,
      ),
    ).toEqual([
      {
        name: 'Brightside Allotment Society',
        legal_form: 'community_benefit_society',
        address_postcode: 'BR1 4TT',
        created_by: manager,
      },
    ]);
    expect(
      await row(
        a,
        'SELECT scheme, identifier, verified_at, verified_by FROM party.organisation_identifier WHERE organisation_id = $1',
        id,
      ),
    ).toEqual([{ scheme: 'GB-CHC', identifier: '1000031', verified_at: null, verified_by: null }]);
    expect(await row(a, 'SELECT id FROM party.relationship WHERE object_id = $1', id)).toEqual([]);
  });

  it('creates a person with their email in its stored form and no account, consent or contact', async () => {
    const id = await create(a, person({ phone: '' }), manager);

    expect(
      await row(
        a,
        'SELECT given_name, family_name, email, phone, user_id, created_by FROM party.person WHERE id = $1',
        id,
      ),
    ).toEqual([
      {
        given_name: 'Ada',
        family_name: 'Lovelace',
        email: 'ada@example.test',
        phone: null,
        user_id: null,
        created_by: manager,
      },
    ]);
    expect(await row(a, 'SELECT id FROM party.consent WHERE person_id = $1', id)).toEqual([]);
    expect(await row(a, 'SELECT id FROM party.relationship WHERE subject_id = $1', id)).toEqual([]);
  });

  it('refuses a member without crm.imports.run, a suspended one, and one of another tenant', async () => {
    const before = await counts(a);
    await expect(create(a, person(), reviewer)).rejects.toBe(forbidden);
    await expect(create(a, person(), suspended)).rejects.toBe(forbidden);
    await expect(create(a, person(), managerB)).rejects.toBe(forbidden);
    await expect(create(a, person(), randomUUID())).rejects.toBe(forbidden);
    expect(await counts(a)).toBe(before);
  });

  it('refuses an invalid record before it checks anyone, and writes nothing', async () => {
    const before = await counts(a);
    await expect(create(a, person({ givenName: '' }), manager)).rejects.toBe(invalid);
    await expect(
      create(a, organisation({ website: 'http://insecure.example' }), manager),
    ).rejects.toBe(invalid);
    expect(await counts(a)).toBe(before);
  });

  it('makes the record in the transaction’s tenant, never another', async () => {
    const id = await create(b, person({ email: 'only.b@example.test' }), managerB);
    expect(await row(b, 'SELECT id FROM party.person WHERE id = $1', id)).toHaveLength(1);
    expect(await row(a, 'SELECT id FROM party.person WHERE id = $1', id)).toEqual([]);
    await expect(create(a, person(), managerB)).rejects.toBe(forbidden);
  });
});
