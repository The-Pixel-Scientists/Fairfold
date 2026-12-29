// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every engage table (architecture rule 2), and
// each composite foreign key refusing another tenant's membership, mailing
// or person.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addEngageParts,
  deliveryRow,
  insertOutcome,
  mailingRow,
  addServiceLink,
  serviceLinkRow,
  servicePersonRow,
  serviceShareRow,
  type EngageParts,
} from './fixtures.ts';
import { addAward, addPictureFile, addStory as addPictured, pageRow } from './page-fixtures.ts';

/** A draft story, written and last changed by the member. */
const storyRow = (tenant: TestTenant, member: string): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic story',
  body: 'A plainly synthetic story.',
  created_by: member,
  updated_by: member,
});

const addStory = async (client: pg.ClientBase, tenant: TestTenant) => {
  const member = await addMember(client, tenant);
  return { member, story: await insertRow(client, 'engage.story', storyRow(tenant, member)) };
};

/** An event on one day, made and last changed by the member. */
const eventRow = (tenant: TestTenant, member: string): Row => ({
  tenant_id: tenant.id,
  title: 'Synthetic convening',
  kind: 'convening',
  starts_on: '2027-03-01',
  created_by: member,
  updated_by: member,
});

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'engage.mailing': async (client, tenant) => mailingRow(tenant, await addMember(client, tenant)),
  'engage.delivery': async (client, tenant) => {
    const parts = await addEngageParts(client, tenant);
    return deliveryRow(tenant, parts.mailing, parts.person);
  },
  'engage.story': async (client, tenant) => storyRow(tenant, await addMember(client, tenant)),
  'engage.mailing_template': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return {
      tenant_id: tenant.id,
      name: 'Synthetic template',
      subject: 'Synthetic subject',
      body: 'A plainly synthetic body.',
      created_by: member,
      updated_by: member,
    };
  },
  'engage.story_consent': async (client, tenant) => {
    const { member, story } = await addStory(client, tenant);
    return {
      tenant_id: tenant.id,
      story_id: story,
      person_id: await addPerson(client, tenant),
      given_on: '2026-12-01',
      given_how: 'in_writing',
      created_by: member,
      updated_by: member,
    };
  },
  'engage.story_picture': async (client, tenant) => {
    const { member, story } = await addStory(client, tenant);
    return {
      tenant_id: tenant.id,
      story_id: story,
      file_id: await addPictureFile(client, tenant, member),
      alt_text: 'A synthetic picture',
      usage_right: 'own',
      shows_people: false,
      created_by: member,
      updated_by: member,
    };
  },
  'engage.story_picture_person': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const { story, picture, consent } = await addPictured(client, tenant, member, {
      namesPerson: false,
      publish: false,
    });
    return { tenant_id: tenant.id, story_id: story, picture_id: picture, consent_id: consent };
  },
  'engage.public_page': async (client, tenant) => pageRow(tenant, await addMember(client, tenant)),
  'engage.unlisted_award': async (client, tenant) => {
    const { application, manager } = await addAward(client, tenant);
    return {
      tenant_id: tenant.id,
      application_id: application,
      reason: 'Synthetic reason',
      created_by: manager,
    };
  },
  'engage.service_link': async (client, tenant) =>
    serviceLinkRow(tenant, await addMember(client, tenant)),
  'engage.service_share': async (client, tenant) => {
    const { member, link } = await addServiceLink(client, tenant);
    return serviceShareRow(tenant, link, member);
  },
  'engage.service_person': async (client, tenant) => {
    const { link } = await addServiceLink(client, tenant);
    return servicePersonRow(tenant, link, await addPerson(client, tenant));
  },
  'engage.event': async (client, tenant) => eventRow(tenant, await addMember(client, tenant)),
  'engage.event_attendee': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const event = await insertRow(client, 'engage.event', eventRow(tenant, member));
    return {
      tenant_id: tenant.id,
      event_id: event,
      person_id: await addPerson(client, tenant),
      status: 'registered',
      created_by: member,
      updated_by: member,
    };
  },
};

describe('engage cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('engage foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: EngageParts;
  let other: EngageParts;

  beforeAll(async () => {
    const add = (tenant: TestTenant) =>
      asMigratorIn(tenant.id, (client) => addEngageParts(client, tenant));
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
  });

  it('refuse each reference to another tenant', async () => {
    const link = async (inTenant: TestTenant) =>
      (await asMigratorIn(inTenant.id, (client) => addServiceLink(client, inTenant))).link;
    const theirs = await link(await createTestTenant());
    const cases: [string, string, Row][] = [
      ['membership', 'engage.mailing', mailingRow(a, other.member)],
      ['person', 'engage.delivery', deliveryRow(a, own.mailing, other.person)],
      ['mailing', 'engage.delivery', deliveryRow(a, other.mailing, own.person)],
      ['membership', 'engage.service_link', serviceLinkRow(a, other.member)],
      ['link', 'engage.service_share', serviceShareRow(a, theirs, own.member)],
    ];
    for (const [kind, table, row] of cases) {
      expect(await insertOutcome('app_api', a, table, row), `${table} with B's ${kind}`).toBe(
        '23503',
      );
    }
    const mine = await link(a);
    for (const row of [
      servicePersonRow(a, theirs, own.person),
      servicePersonRow(a, mine, other.person),
    ]) {
      expect(await insertOutcome('app_worker', a, 'engage.service_person', row)).toBe('23503');
    }
  });
});
