// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who the funder knows (modules/crm contracts/reach.ts), through the whole
// API as app_api: contact recorded in crm set against what each organisation
// is to grants. Every figure is the count of the list behind it, a contact
// with a person counts for their organisation, a decision nobody has been
// sent does not show, and no person is named.

import type { Reach, ReachedPage } from '@pixel-scientists/crm/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { noteRow } from '../../../packages/db/test/crm/fixtures.ts';
import { addOrganisation, addPerson } from '../../../packages/db/test/party/fixtures.ts';
import { asMigratorIn, insertRow } from '../../../packages/db/test/tenants.ts';
import { accepted, startDecisionsApi, type DecisionsApi } from './decisions-api.ts';
import { switchModule } from './modules-on.ts';
import { answer } from './programme-api.ts';
import { addMember, type Member } from './settings-api.ts';

vi.setConfig({ testTimeout: 60_000 });

const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

let t: DecisionsApi;
/** Organisations by what they are, and a person who speaks for one of them. */
let live: string;
let pending: string;
let quiet: string;
let linked: string;
/** Reads CRM, and no applications. */
let coordinator: Member;

const reach = () => answer<Reach>(t.send(t.managerA, 'GET', '/console/crm/reach'));
const listed = (query: string) =>
  answer<ReachedPage>(t.send(t.managerA, 'GET', `/console/crm/reach/organisations?${query}`));
const one = async (id: string) =>
  (await listed('')).organisations.find((organisation) => organisation.id === id);

const organisationOf = async (submission: string) => {
  const [row] = await t.rows<{ id: string }>(
    'SELECT organisation_id AS id FROM grants.application WHERE id = $1',
    [submission],
  );
  return row?.id ?? '';
};

beforeAll(async () => {
  t = await startDecisionsApi('41603');
  await switchModule(t.tenantA, 'crm');
  coordinator = await addMember(t.tenantA, 'console', 'volunteer_coordinator');
  const round = await t.reviewRound();
  const sent = await t.submission(round);
  await t.recorded(sent, accepted(15_000));
  await answer(t.release(round.open.round.id));
  live = await organisationOf(sent);
  const unsent = await t.submission(await t.reviewRound());
  await t.recorded(unsent, accepted(9_000));
  pending = await organisationOf(unsent);

  await asMigratorIn(t.tenantA.id, async (client) => {
    const { rows } = await client.query<{ id: string }>('SELECT id FROM app.membership LIMIT 1');
    const member = rows[0]?.id ?? '';
    quiet = await addOrganisation(client, t.tenantA, { name: 'Synthetic Quiet Trust' });
    linked = await addOrganisation(client, t.tenantA, { name: 'Synthetic Linked Trust' });
    const trustee = await addPerson(client, t.tenantA);
    const link = (kind: string, from: string, fromKind: string, to: string, ends?: string) =>
      insertRow(client, 'crm.relationship', {
        tenant_id: t.tenantA.id,
        kind,
        from_party_id: from,
        from_kind: fromKind,
        to_party_id: to,
        ends_on: ends ?? null,
        created_by: member,
        updated_by: member,
      });
    await link('partner', linked, 'organisation', live);
    await link('partner', quiet, 'organisation', live, '2020-01-01');
    await link('trustee', trustee, 'person', linked);
    const contact = (party: string, kind: string, days: number) =>
      insertRow(
        client,
        'crm.interaction',
        noteRow(t.tenantA, party, member, { kind, occurred_at: ago(days) }),
      );
    await contact(live, 'call', 500);
    await contact(live, 'note', 1);
    await contact(trustee, 'meeting', 10);
    await contact(trustee, 'call', 40);
  });
}, 60_000);

afterAll(async () => {
  await t.close();
});

describe('who the funder knows', () => {
  it('counts what its lists show, for every group and band', async () => {
    const figures = await reach();
    expect(figures.months).toHaveLength(12);
    for (const { standing, organisations, spoken } of figures.groups) {
      const own = `standing=${String(standing)}`;
      expect((await listed(own)).total, own).toBe(organisations);
      for (const [band, count] of Object.entries(spoken)) {
        expect((await listed(`${own}&spoken=${band}`)).total, `${own} ${band}`).toBe(count);
      }
    }
    expect((await listed('linked=any')).total).toBe(figures.linked);
    expect((await listed('linked=funded')).total).toBe(figures.introductions.organisations);
    const all = (await listed('')).total;
    expect((await listed('spoken=recent')).total + (await listed('spoken=quiet')).total).toBe(all);
  });

  it('counts a contact with a person for their organisation, and never a note', async () => {
    expect((await one(live))?.lastSpoken).toMatchObject({ kind: 'call' });
    expect((await listed('standing=live&spoken=older')).organisations.map(({ id }) => id)).toEqual([
      live,
    ]);
    expect((await one(linked))?.lastSpoken).toMatchObject({ kind: 'meeting' });
    expect((await one(quiet))?.lastSpoken).toBeNull();
  });

  it('shows who a grantee could introduce, by the links open today', async () => {
    const { introductions, links } = await reach();
    expect(introductions.first).toEqual([
      {
        id: linked,
        name: 'Synthetic Linked Trust',
        standing: 'never',
        through: [{ id: live, name: expect.any(String) as string }],
      },
    ]);
    expect(links).toContainEqual({
      label: 'Partner',
      from: 'organisation',
      links: 1,
      organisations: 2,
    });
    expect(links).toContainEqual({ label: 'Trustee', from: 'person', links: 1, organisations: 1 });
  });

  it('counts contact by month and kind, and none from before the first month', async () => {
    const { months, today } = await reach();
    expect(months.at(-1)?.month).toBe(today.slice(0, 7));
    const total = (kind: 'call' | 'meeting' | 'email') =>
      months.reduce((sum, month) => sum + month[kind], 0);
    // The call 500 days ago is too old, and a note is not a contact.
    expect([total('call'), total('meeting'), total('email')]).toEqual([1, 1, 0]);
  });

  it('says nothing of grants to a member who may not read applications (#897)', async () => {
    const figures = await answer<Reach>(t.send(coordinator, 'GET', '/console/crm/reach'));
    expect(figures.grants).toBe(false);
    expect(figures.groups.map(({ standing }) => standing)).toEqual([null]);
    expect(figures.introductions).toEqual({ organisations: 0, first: [] });
    const own = (query: string) =>
      answer<ReachedPage>(t.send(coordinator, 'GET', `/console/crm/reach/organisations?${query}`));
    const everyone = await own('');
    expect(everyone.total).toBe((await listed('')).total);
    expect(everyone.organisations.every(({ standing }) => standing === null)).toBe(true);
    // Nor by asking for one group at a time.
    for (const query of ['live', 'funded', 'applied', 'never', 'unfunded']) {
      expect((await own(`standing=${query}`)).total, query).toBe(0);
    }
    expect((await own('linked=funded')).total).toBe(0);
  });

  it('says nothing of a decision that has not been sent', async () => {
    expect((await one(pending))?.standing).toBe('applied');
  });

  it('puts every organisation in one group while grants is off', async () => {
    await switchModule(t.tenantA, 'grants', false);
    try {
      const figures = await reach();
      expect(figures.grants).toBe(false);
      expect(figures.groups).toHaveLength(1);
      expect(figures.groups[0]?.standing).toBeNull();
      expect(figures.introductions.organisations).toBe(0);
    } finally {
      await switchModule(t.tenantA, 'grants');
    }
  });

  it('refuses a reviewer', async () => {
    for (const path of ['/console/crm/reach', '/console/crm/reach/organisations']) {
      expect((await t.send(t.reviewerA, 'GET', path)).statusCode).toBe(403);
    }
  });
});
