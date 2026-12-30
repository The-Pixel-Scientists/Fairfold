// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Party's consent history read (as app_api, a member's request) and name read
// (as app_worker, a job) against the test database. Every call is in its own
// tenant transaction. Names and addresses are invented.

import { randomUUID } from 'node:crypto';

import type { Permission } from '@pixel-scientists/domain/platform';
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
import {
  applicantsMatching,
  consoleOrganisation,
  listOrganisations,
  peopleMatching,
} from './organisations.ts';
import { partyConsentHistory, partyNames, type ReadContext } from './reads.ts';
import type { Tx } from './tables.ts';

type Database = ReturnType<typeof createDatabase<unknown>>;

let api: Database;
let worker: Database;
let a: TestTenant;
let b: TestTenant;
let member: string;
let memberB: string;
let personA: string;
let personB: string;

const refused = new Error('Refused.');
const history = partyConsentHistory({ forbidden: () => refused });
const held = new Set<Permission>(['privacy.requests.manage']);

const asApi = <T>(tenant: TestTenant, work: (tx: Tx) => Promise<T>) =>
  withTenant(api, trustedTenantId(tenant.id), work);
const asWorker = <T>(tenant: TestTenant, work: (tx: Tx) => Promise<T>) =>
  withTenant(worker, trustedTenantId(tenant.id), work);

function readHistory(tenant: TestTenant, id: string, permissions: ReadonlySet<Permission> = held) {
  return asApi(tenant, (tx) => {
    const ctx: ReadContext = { tx, membership: { permissions } };
    return history.consentHistory(ctx, id);
  });
}

const consent = (tenant: TestTenant, person: string, change: Record<string, unknown>) =>
  asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'party.consent', {
      tenant_id: tenant.id,
      person_id: person,
      purpose: 'future_funding',
      channel: 'email',
      privacy_notice_version: '2026-10.1',
      source: 'portal',
      recorded_by: tenant.id === b.id ? memberB : member,
      ...change,
    }),
  );

beforeAll(async () => {
  const apiSettings = databaseSettings('app_api', 4);
  api = createDatabase({
    host: apiSettings.host,
    port: apiSettings.port,
    database: apiSettings.database,
    password: apiSettings.password,
    role: 'app_api',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  const workerSettings = databaseSettings('app_worker', 4);
  worker = createDatabase({
    host: workerSettings.host,
    port: workerSettings.port,
    database: workerSettings.database,
    password: workerSettings.password,
    role: 'app_worker',
    maxConnections: 4,
    applicationName: 'tps-db-tests',
  });
  [a, b] = await Promise.all([createTestTenant(), createTestTenant()]);
  member = await asMigratorIn(a.id, (client) => addMember(client, a));
  memberB = await asMigratorIn(b.id, (client) => addMember(client, b));
  personA = await asMigratorIn(a.id, (client) => addPerson(client, a));
  personB = await asMigratorIn(b.id, (client) => addPerson(client, b));
}, 60_000);

afterAll(async () => {
  await Promise.all([api.destroy(), worker.destroy()]);
});

describe('partyConsentHistory', { timeout: 30_000 }, () => {
  it("returns every choice, oldest first, with the five fields, the purpose's name now, and nothing about who recorded it", async () => {
    await consent(a, personA, { state: 'given', recorded_at: '2026-10-01T09:00:00Z' });
    await consent(a, personA, { state: 'withdrawn', recorded_at: '2026-11-01T09:00:00Z' });
    expect(await readHistory(a, personA)).toEqual([
      {
        purpose: 'future_funding',
        purposeLabel: 'Future funding opportunities',
        channel: 'email',
        state: 'given',
        privacyNoticeVersion: '2026-10.1',
        recordedAt: '2026-10-01T09:00:00.000Z',
      },
      {
        purpose: 'future_funding',
        purposeLabel: 'Future funding opportunities',
        channel: 'email',
        state: 'withdrawn',
        privacyNoticeVersion: '2026-10.1',
        recordedAt: '2026-11-01T09:00:00.000Z',
      },
    ]);
  });

  it('returns an empty list for a person with no choices, and null for an id that is no person', async () => {
    const fresh = await asMigratorIn(a.id, (client) => addPerson(client, a));
    expect(await readHistory(a, fresh)).toEqual([]);
    expect(await readHistory(a, randomUUID())).toBeNull();
    const organisation = await asMigratorIn(a.id, (client) => addOrganisation(client, a));
    expect(await readHistory(a, organisation)).toBeNull();
  });

  it('refuses a member without the permission, before it reads anything', async () => {
    await expect(readHistory(a, personA, new Set())).rejects.toBe(refused);
    await expect(
      readHistory(a, personA, new Set<Permission>(['assure.screening.run'])),
    ).rejects.toBe(refused);
  });

  it("returns nothing of another tenant's person, even when asked for by id", async () => {
    await consent(b, personB, { state: 'given' });
    expect(await readHistory(a, personB)).toBeNull();
    expect(await readHistory(b, personA)).toBeNull();
    expect(await readHistory(b, personB)).toHaveLength(1);
  });
});

describe('partyNames', { timeout: 30_000 }, () => {
  const names = (tenant: TestTenant, id: string) =>
    asWorker(tenant, (tx) => partyNames.names(tx, id));

  it("returns an organisation's name and its current contacts' names", async () => {
    const organisation = await asMigratorIn(a.id, (client) =>
      addOrganisation(client, a, { name: 'Brightside Allotment Society' }),
    );
    const [current, ended, unnamed] = await asMigratorIn(a.id, async (client) => [
      await addPerson(client, a, { given_name: 'Ada', family_name: 'Lovelace' }),
      await addPerson(client, a, { given_name: 'Grace', family_name: 'Hopper' }),
      await addPerson(client, a),
    ]);
    await asMigratorIn(a.id, async (client) => {
      for (const [person, endsOn] of [
        [current, null],
        [ended, '2026-01-31'],
        [unnamed, null],
      ] as const) {
        await insertRow(client, 'party.relationship', {
          tenant_id: a.id,
          type: 'contact_for',
          subject_id: person,
          subject_kind: 'person',
          object_id: organisation,
          object_kind: 'organisation',
          starts_on: '2026-01-01',
          ends_on: endsOn,
        });
      }
    });
    expect(await names(a, organisation)).toEqual([
      { partyId: organisation, kind: 'organisation', name: 'Brightside Allotment Society' },
      { partyId: current, kind: 'person', name: 'Ada Lovelace' },
    ]);
  });

  it('lists nobody who has been erased among the contacts staff see (#469)', async () => {
    const [organisation, current, erased] = await asMigratorIn(a.id, async (client) => {
      const made = [
        await addOrganisation(client, a, { name: 'Brightside Allotment Society' }),
        await addPerson(client, a, { given_name: 'Ada', family_name: 'Lovelace' }),
        await addPerson(client, a),
      ] as const;
      for (const person of [made[1], made[2]]) {
        await insertRow(client, 'party.relationship', {
          tenant_id: a.id,
          type: 'contact_for',
          subject_id: person,
          subject_kind: 'person',
          object_id: made[0],
          object_kind: 'organisation',
          starts_on: '2026-01-01',
        });
      }
      await client.query('UPDATE party.person SET email = $1 WHERE id = $2', [
        `${made[2]}@erased.invalid`,
        made[2],
      ]);
      await client.query("UPDATE party.party SET status = 'erased' WHERE id = $1", [made[2]]);
      return made;
    });
    const found = await asApi(a, (tx) => consoleOrganisation(tx, organisation));
    expect(found?.contacts.map(({ personId }) => personId)).toEqual([current]);
    expect(erased).not.toBe(current);
  });

  it("returns a person's name, one name when they give only one, and none before they have one", async () => {
    const [both, family, none] = await asMigratorIn(a.id, async (client) => [
      await addPerson(client, a, { given_name: 'Ada', family_name: 'Lovelace' }),
      await addPerson(client, a, { family_name: 'Hopper' }),
      await addPerson(client, a),
    ]);
    expect(await names(a, both)).toEqual([{ partyId: both, kind: 'person', name: 'Ada Lovelace' }]);
    expect(await names(a, family)).toEqual([{ partyId: family, kind: 'person', name: 'Hopper' }]);
    expect(await names(a, none)).toEqual([]);
  });

  it('returns null for a party that is not in the tenant, or is merged away', async () => {
    expect(await names(a, randomUUID())).toBeNull();
    const [gone, survivor] = await asMigratorIn(a.id, async (client) => [
      await addPerson(client, a, { given_name: 'Old', family_name: 'Record' }),
      await addPerson(client, a, { given_name: 'New', family_name: 'Record' }),
    ]);
    await asMigratorIn(a.id, (client) =>
      client.query("UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1", [
        gone,
        survivor,
      ]),
    );
    expect(await names(a, gone)).toBeNull();
  });

  it("returns nothing of another tenant's party, and none of its contacts", async () => {
    const organisation = await asMigratorIn(b.id, (client) => addOrganisation(client, b));
    expect(await names(a, organisation)).toBeNull();
    expect(await names(a, personB)).toBeNull();
    expect(await names(b, organisation)).toHaveLength(1);
  });
});

describe('names searched for from a list', { timeout: 30_000 }, () => {
  let shed: string;
  let centre: string;
  let fellow: string;

  beforeAll(async () => {
    const mark = randomUUID().slice(0, 8);
    [shed, centre, fellow] = await asMigratorIn(a.id, async (client) => [
      // As a phone or a word processor writes it, and as a keyboard does.
      await addOrganisation(client, a, { name: `Marrow ${mark} Men\u2019s Shed` }),
      await addOrganisation(client, a, { name: `Marrow ${mark} Women's Centre` }),
      await addPerson(client, a, {
        given_name: 'Niamh',
        family_name: `O\u2019Marrow\u2013${mark}`,
      }),
    ]);
    names = { shed: `marrow ${mark} men's shed`, centre: `Marrow ${mark} Women\u2019s`, mark };
  }, 60_000);
  let names: { shed: string; centre: string; mark: string };

  it('finds an organisation whichever apostrophe its name or the search was typed with', async () => {
    expect(await asApi(a, (tx) => applicantsMatching(tx, names.shed))).toEqual([shed]);
    expect(await asApi(a, (tx) => applicantsMatching(tx, names.centre))).toEqual([centre]);
    const page = await asApi(a, (tx) => listOrganisations(tx, { search: names.shed }));
    expect(page?.organisations.map(({ id }) => id)).toEqual([shed]);
  });

  it('finds a person whichever apostrophe or dash their name or the search was typed with', async () => {
    expect(await asApi(a, (tx) => peopleMatching(tx, `o'marrow-${names.mark}`))).toEqual([fellow]);
    expect(
      await asApi(a, (tx) => applicantsMatching(tx, `O\u2018Marrow\u2014${names.mark}`)),
    ).toEqual([fellow]);
  });

  it('finds a name with or without its accents, however either was typed (#723)', async () => {
    const [cafe, zoe] = await asMigratorIn(a.id, async (client) => [
      await addOrganisation(client, a, { name: `${names.mark} Repair Caf\u00E9` }),
      // The accent as a character of its own, as some systems export it.
      await addPerson(client, a, { given_name: 'Zoe\u0308', family_name: `Bell${names.mark}` }),
    ]);
    for (const typed of ['repair cafe', 'REPAIR CAF\u00C9', 'repair cafe\u0301']) {
      const search = `${names.mark} ${typed}`;
      expect(await asApi(a, (tx) => applicantsMatching(tx, search)), typed).toEqual([cafe]);
      const page = await asApi(a, (tx) => listOrganisations(tx, { search }));
      expect(
        page?.organisations.map(({ id }) => id),
        typed,
      ).toEqual([cafe]);
    }
    for (const typed of ['zoe', 'Zo\u00EB']) {
      const search = `${typed} bell${names.mark}`;
      expect(await asApi(a, (tx) => peopleMatching(tx, search)), typed).toEqual([zoe]);
    }
    expect(await asApi(a, (tx) => applicantsMatching(tx, `${names.mark} repair caf.`))).toEqual([]);
  });

  it('still takes a percent sign or an underscore in a search as that character', async () => {
    expect(await asApi(a, (tx) => applicantsMatching(tx, `Marrow ${names.mark} %`))).toEqual([]);
    expect(await asApi(a, (tx) => applicantsMatching(tx, `Marrow_${names.mark}`))).toEqual([]);
  });

  it("finds nothing of another tenant's", async () => {
    expect(await asApi(b, (tx) => applicantsMatching(tx, names.shed))).toEqual([]);
  });
});
