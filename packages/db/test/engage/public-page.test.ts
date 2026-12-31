// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The public reads behind a funder's page (migration 0436, ADR 0071). They
// show released awards and published stories and nothing else, and a tenant
// that has not published a page shows nothing. One tenant's slug never
// reaches another's, whatever tenant is set; only app_api runs them; and a
// picture is shown only with its story.

import { beforeAll, describe, expect, it } from 'vitest';

import { APP_ROLES, withClient } from '../connect.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { aVariationRequest } from '../grants/variation-fixtures.ts';
import {
  addAward,
  addStory,
  pageRow,
  publicFunding,
  publicPicture,
  publicStories,
  switchOn,
  type TestAward,
  type TestStory,
} from './page-fixtures.ts';

let a: TestTenant;
let b: TestTenant;
let member: string;
let listed: TestAward;
let heldBack: TestAward;
let story: TestStory;
let other: TestStory;

beforeAll(async () => {
  [a, b] = await Promise.all([createTestTenant(), createTestTenant()]);
  await asMigratorIn(a.id, async (client) => {
    member = await addMember(client, a);
    await switchOn(client, a, ['engage', 'grants']);
    await insertRow(client, 'engage.public_page', pageRow(a, member));
    listed = await addAward(client, a);
    heldBack = await addAward(client, a, { amount_minor: 900_000 });
    await insertRow(client, 'engage.unlisted_award', {
      tenant_id: a.id,
      application_id: heldBack.application,
      reason: 'The address is confidential.',
      created_by: member,
    });
    const takenBack = await addAward(client, a, { amount_minor: 800_000 });
    await insertRow(client, 'grants.grant_status', {
      tenant_id: a.id,
      application_id: takenBack.application,
      status: 'offer_withdrawn',
      effective_on: '2026-12-01',
      recorded_by: takenBack.manager,
    });
    await addAward(client, a, { outcome: 'declined', amount_minor: null, currency: null });
    await addAward(client, a, {}, false);
    story = await addStory(client, a, member);
    await addStory(client, a, member, { publish: false });
  });
  await asMigratorIn(b.id, async (client) => {
    const theirs = await addMember(client, b);
    await switchOn(client, b, ['engage', 'grants']);
    await insertRow(client, 'engage.public_page', pageRow(b, theirs));
    await addAward(client, b);
    other = await addStory(client, b, theirs);
  });
}, 60_000);

/** Changes the page for one read, then puts it back. */
async function withPage<T>(change: string, read: () => Promise<T>): Promise<T> {
  await asMigratorIn(a.id, (client) => client.query(`UPDATE engage.public_page SET ${change}`));
  try {
    return await read();
  } finally {
    await asMigratorIn(a.id, (client) =>
      client.query(
        `UPDATE engage.public_page SET published = true, show_stories = true, show_awards = true,
                show_amounts = true, include_individuals = false, awards_from = NULL`,
      ),
    );
  }
}

describe('engage.public_funding()', { timeout: 60_000 }, () => {
  it('shows a released award by its organisation, and nothing held back, taken back, declined or waiting', async () => {
    const read = await publicFunding(a.slug);
    expect(read?.code).toBe('ok');
    expect(read?.page).toMatchObject({
      found: 1,
      recipients: 1,
      showsAwards: true,
      amounts: [{ currency: 'GBP', amountMinor: 1_500_000 }],
      programmes: [{ id: listed.programme, awards: 1 }],
      awards: [{ amountMinor: 1_500_000, currency: 'GBP' }],
    });
    expect(Object.keys(read?.page?.awards[0] ?? {}).sort()).toEqual(
      ['amountMinor', 'awardedOn', 'currency', 'programme', 'recipient', 'round'].sort(),
    );
    expect(JSON.stringify(read)).not.toContain(listed.application);
  });

  it('filters by programme, year and name, and pages', async () => {
    const all = await publicFunding(a.slug);
    const year = all?.page?.years[0]?.year ?? 0;
    const name = String(all?.page?.awards[0]?.['recipient']);
    const found = async (filters: Parameters<typeof publicFunding>[1]) =>
      (await publicFunding(a.slug, filters))?.page?.found;
    expect(await found({ programme: listed.programme, year, search: name.toUpperCase() })).toBe(1);
    expect(await found({ programme: heldBack.programme })).toBe(0);
    expect(await found({ year: year - 1 })).toBe(0);
    expect(await found({ search: '%' })).toBe(0);
    const beyond = await publicFunding(a.slug, { skip: 20 });
    expect(beyond?.page).toMatchObject({ found: 1, awards: [] });
  });

  it('finds a recipient whichever apostrophe, dash or accent its name was saved with (#724)', async () => {
    const rename = (name: string) =>
      asMigratorIn(a.id, async (client) => {
        const { rows } = await client.query<{ name: string }>(
          `SELECT o.name FROM party.organisation AS o
             JOIN grants.application AS p ON p.organisation_id = o.id WHERE p.id = $1`,
          [listed.application],
        );
        await client.query(
          `UPDATE party.organisation SET name = $2
            WHERE id = (SELECT organisation_id FROM grants.application WHERE id = $1)`,
          [listed.application, name],
        );
        return rows[0]?.name ?? '';
      });
    const before = await rename('Women\u2019s Café \u2013 Hollinsea');
    const found = async (search: string) => (await publicFunding(a.slug, { search }))?.page?.found;
    try {
      expect(await found("women's cafe")).toBe(1);
      expect(await found('WOMEN\u2019S CAFÉ - holl')).toBe(1);
      expect(await found('womens')).toBe(0);
      await rename("Women's Cafe - Hollinsea");
      expect(await found('Women\u2019s Café \u2014 Hollinsea')).toBe(1);
    } finally {
      await rename(before);
    }
  });

  it('shows the award its last variation left, and keeps an offer until the day it is withdrawn', async () => {
    const tenant = await createTestTenant();
    const approval = await aVariationRequest(tenant);
    await asMigratorIn(tenant.id, async (client) => {
      const theirs = await addMember(client, tenant);
      await switchOn(client, tenant, ['engage', 'grants']);
      await insertRow(client, 'engage.public_page', pageRow(tenant, theirs));
      const award = await addAward(client, tenant);
      const variation = await insertRow(client, 'grants.variation', {
        tenant_id: tenant.id,
        application_id: award.application,
        reason: 'The project grew.',
        award_before_minor: 1_500_000,
        award_after_minor: 1_750_000,
        payments: JSON.stringify([]),
        approval_request_id: approval,
        created_by: award.manager,
      });
      await client.query(
        "UPDATE grants.variation SET status = 'applied', settled_by = $2 WHERE id = $1",
        [variation, award.manager],
      );
      await insertRow(client, 'grants.grant_status', {
        tenant_id: tenant.id,
        application_id: award.application,
        status: 'offer_withdrawn',
        effective_on: '2999-01-01',
        recorded_by: award.manager,
      });
    });
    expect((await publicFunding(tenant.slug))?.page).toMatchObject({
      found: 1,
      amounts: [{ currency: 'GBP', amountMinor: 1_750_000 }],
      awards: [{ amountMinor: 1_750_000 }],
    });
  });

  it('leaves out what the funder chose not to show', async () => {
    const quiet = await withPage('show_amounts = false', () => publicFunding(a.slug));
    expect(quiet?.page).toMatchObject({ amounts: [], awards: [{ amountMinor: null }] });
    const later = await withPage("awards_from = '2999-01-01'", () => publicFunding(a.slug));
    expect(later?.page).toMatchObject({ found: 0, programmes: [], years: [] });
    const none = await withPage('show_awards = false', () => publicFunding(a.slug));
    expect(none?.page).toMatchObject({ showsAwards: false, found: 0 });
  });

  it('shows awards to people only when asked, and never names one', async () => {
    await asMigratorIn(a.id, async (client) => {
      const award = await addAward(client, a, { amount_minor: 200_000 });
      // The fixture's applicant becomes a person applying as themselves.
      await client.query('ALTER TABLE grants.application DISABLE TRIGGER USER');
      await client.query(
        `UPDATE grants.application SET applicant_kind = 'individual', organisation_id = NULL
          WHERE id = $1`,
        [award.application],
      );
      await client.query('ALTER TABLE grants.application ENABLE TRIGGER USER');
    });
    expect((await publicFunding(a.slug))?.page?.found).toBe(1);
    const asked = await withPage('include_individuals = true', () => publicFunding(a.slug));
    expect(asked?.page?.found).toBe(2);
    expect(asked?.page?.awards.filter((award) => award['recipient'] === null)).toHaveLength(1);
  });

  it('says a page is off, and says nothing of a funder it does not know', async () => {
    const off = await withPage('published = false', () => publicFunding(a.slug));
    expect(off).toEqual({ code: 'off', page: null });
    expect(await publicFunding('no-such-funder')).toEqual({ code: 'not_found', page: null });
  });
});

describe('engage.public_stories() and engage.public_story_picture()', { timeout: 60_000 }, () => {
  it('show a published story with what its pictures show', async () => {
    const read = await publicStories(a.slug);
    expect(read?.page).toMatchObject({
      found: 1,
      stories: [
        {
          id: story.story,
          pictures: [{ id: story.picture, altText: 'Two people planting a tree' }],
        },
      ],
    });
    expect(JSON.stringify(read)).not.toContain(story.person);
    expect((await publicPicture(a.slug, story.story, story.picture))?.storage_key).toBe(
      `clean/${a.id}/${story.file}`,
    );
  });

  it('show nothing while the page is off or leaves stories out', async () => {
    for (const change of ['published = false', 'show_stories = false']) {
      const read = await withPage(change, () =>
        Promise.all([publicStories(a.slug), publicPicture(a.slug, story.story, story.picture)]),
      );
      expect(read).toEqual([{ code: 'not_found', page: null }, undefined]);
    }
  });

  it('drop a story once a person in it is no longer on record', async () => {
    await asMigratorIn(a.id, async (client) => {
      const gone = await addStory(client, a, member);
      await client.query("UPDATE party.party SET status = 'archived' WHERE id = $1", [gone.person]);
      const survivor = await addStory(client, a, member, { publish: false });
      await client.query(
        "UPDATE party.party SET status = 'merged', merged_into = $2 WHERE id = $1",
        [gone.person, survivor.person],
      );
    });
    expect((await publicStories(a.slug))?.page?.found).toBe(1);
  });
});

describe('each public read', { timeout: 60_000 }, () => {
  it("never reaches another tenant's rows, whatever tenant is set", async () => {
    expect((await publicStories(a.slug, other.story))?.page?.found).toBe(0);
    expect(await publicPicture(a.slug, other.story, other.picture)).toBeUndefined();
    await withClient('app_api', async (client) => {
      await client.query('BEGIN');
      await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [b.id]);
      const { rows } = await client.query<{ page: { stories: { id: string }[] } }>(
        'SELECT page FROM engage.public_stories($1, NULL, 0)',
        [a.slug],
      );
      expect(rows[0]?.page.stories.map(({ id }) => id)).toEqual([story.story]);
      await client.query('ROLLBACK');
    });
  });

  it('is for app_api alone', async () => {
    const calls = [
      'SELECT * FROM engage.public_funding($1, NULL, NULL, NULL, 0)',
      'SELECT * FROM engage.public_stories($1, NULL, 0)',
      'SELECT * FROM engage.public_story_picture($1, gen_random_uuid(), gen_random_uuid())',
    ];
    for (const role of APP_ROLES) {
      for (const call of calls) {
        const code = await withClient(role, async (client) => {
          await client.query('BEGIN');
          try {
            return await outcome(client, call, [a.slug]);
          } finally {
            await client.query('ROLLBACK');
          }
        });
        expect(code, `${role} ${call}`).toBe(role === 'app_api' ? 'ok' : '42501');
      }
    }
  });
});
