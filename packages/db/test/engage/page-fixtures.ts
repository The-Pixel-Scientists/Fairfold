// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Fixtures for the public page (migration 0418, ADR 0071): a page, released
// awards and published stories with pictures, committed as migrator, and the
// public functions called as app_api with no tenant set.

import { createHash } from 'node:crypto';

import type pg from 'pg';

import { withClient } from '../connect.ts';
import { addSubmission, decisionRow, release } from '../grants/decision-fixtures.ts';
import { addPerson } from '../party/fixtures.ts';
import { insertRow, type Row, type TestTenant } from '../tenants.ts';

/** A published page that shows everything but awards to people. */
export const pageRow = (tenant: TestTenant, member: string, change: Row = {}): Row => ({
  tenant_id: tenant.id,
  heading: 'What we fund',
  introduction: 'Synthetic words.',
  show_stories: true,
  show_awards: true,
  show_amounts: true,
  include_individuals: false,
  published: true,
  updated_by: member,
  ...change,
});

export async function switchOn(
  client: pg.ClientBase,
  tenant: TestTenant,
  modules: readonly string[],
): Promise<void> {
  for (const module of modules) {
    await client.query(
      `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by_kind)
       VALUES ($1, $2, true, 'operator') ON CONFLICT DO NOTHING`,
      [tenant.id, module],
    );
  }
}

export interface TestAward {
  readonly application: string;
  readonly organisation: string;
  readonly programme: string;
  readonly decision: string;
  readonly manager: string;
}

/** A decision on a new application, released unless told not to. */
export async function addAward(
  client: pg.ClientBase,
  tenant: TestTenant,
  change: Row = {},
  released = true,
): Promise<TestAward> {
  const submission = await addSubmission(client, tenant);
  const decision = await insertRow(
    client,
    'grants.decision',
    decisionRow(tenant, submission, change),
  );
  if (released) await release(client, decision, submission.manager);
  return {
    application: submission.application,
    organisation: submission.parts.organisation,
    programme: submission.programme,
    decision,
    manager: submission.manager,
  };
}

/** A clean, unlinked picture file. */
export async function addPictureFile(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
): Promise<string> {
  const id = await insertRow(client, 'app.file', {
    tenant_id: tenant.id,
    name: 'Garden.jpg',
    content_type: 'image/jpeg',
    size_bytes: 1024,
    created_by: member,
  });
  await client.query(
    `UPDATE app.file SET scan_state = 'clean', sha256 = $2, storage_key = $3 WHERE id = $1`,
    [id, createHash('sha256').update(id).digest(), `clean/${tenant.id}/${id}`],
  );
  return id;
}

export interface TestStory {
  readonly story: string;
  readonly person: string;
  readonly consent: string;
  readonly picture: string;
  readonly file: string;
}

/** A draft story with one person, who agreed to their picture, and one picture of them. */
export async function addStory(
  client: pg.ClientBase,
  tenant: TestTenant,
  member: string,
  { coversPictures = true, namesPerson = true, publish = true } = {},
): Promise<TestStory> {
  const by = { tenant_id: tenant.id, created_by: member, updated_by: member };
  const story = await insertRow(client, 'engage.story', {
    ...by,
    title: 'A garden for everyone',
    body: 'Synthetic words about a synthetic garden.',
  });
  const person = await addPerson(client, tenant);
  const consent = await insertRow(client, 'engage.story_consent', {
    ...by,
    story_id: story,
    person_id: person,
    given_on: '2026-12-01',
    given_how: 'in_writing',
    covers_pictures: coversPictures,
  });
  const file = await addPictureFile(client, tenant, member);
  const picture = await insertRow(client, 'engage.story_picture', {
    ...by,
    story_id: story,
    file_id: file,
    alt_text: 'Two people planting a tree',
    caption: 'Planting day',
    usage_right: 'own',
    shows_people: true,
  });
  if (namesPerson) {
    await insertRow(client, 'engage.story_picture_person', {
      tenant_id: tenant.id,
      story_id: story,
      picture_id: picture,
      consent_id: consent,
    });
  }
  if (publish) await publishStory(client, story, member);
  return { story, person, consent, picture, file };
}

export const publishStory = (client: pg.ClientBase, story: string, member: string) =>
  client.query(
    `UPDATE engage.story SET state = 'published', published_by = $2, updated_by = $2 WHERE id = $1`,
    [story, member],
  );

export interface FundingPage {
  readonly found: number;
  readonly recipients: number;
  readonly showsAwards: boolean;
  readonly amounts: readonly { currency: string; amountMinor: number }[];
  readonly programmes: readonly { id: string; title: string; awards: number }[];
  readonly years: readonly { year: number; awards: number }[];
  readonly awards: readonly Readonly<Record<string, unknown>>[];
}

interface Filters {
  readonly programme?: string;
  readonly year?: number;
  readonly search?: string;
  readonly skip?: number;
}

/** Reads the page as the public route does: app_api, with no tenant set. */
export const publicFunding = (
  slug: string,
  { programme, year, search, skip }: Filters = {},
): Promise<{ code: string; page: FundingPage | null } | undefined> =>
  withClient('app_api', async (client) => {
    const { rows } = await client.query<{ code: string; page: FundingPage | null }>(
      'SELECT code, page FROM engage.public_funding($1, $2, $3, $4, $5)',
      [slug, programme ?? null, year ?? null, search ?? null, skip ?? 0],
    );
    return rows[0];
  });

export interface StoriesPage {
  readonly found: number;
  readonly stories: readonly {
    readonly id: string;
    readonly title: string;
    readonly pictures: readonly Readonly<Record<string, unknown>>[];
  }[];
}

export const publicStories = (
  slug: string,
  story: string | null = null,
): Promise<{ code: string; page: StoriesPage | null } | undefined> =>
  withClient('app_api', async (client) => {
    const { rows } = await client.query<{ code: string; page: StoriesPage | null }>(
      'SELECT code, page FROM engage.public_stories($1, $2, 0)',
      [slug, story],
    );
    return rows[0];
  });

export const publicPicture = (
  slug: string,
  story: string,
  picture: string,
): Promise<{ storage_key: string } | undefined> =>
  withClient('app_api', async (client) => {
    const { rows } = await client.query<{ storage_key: string }>(
      'SELECT * FROM engage.public_story_picture($1, $2, $3)',
      [slug, story, picture],
    );
    return rows[0];
  });
