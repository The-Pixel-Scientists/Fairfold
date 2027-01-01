// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Pictures in stories and the public page of what a funder funds (#400, ADR
// 0071), through the whole API against the test database and the development
// SeaweedFS and clamd: staff upload a picture, add it to a story with what
// it shows and who is in it, publish the story and the page, and anyone reads
// them with no session. Every name is invented.

import { randomUUID } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';

import { engageRefusals } from '@pixel-scientists/engage/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { addAward, addPictureFile } from '../../../packages/db/test/engage/page-fixtures.ts';
import { addPerson } from '../../../packages/db/test/party/fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  type TestTenant,
} from '../../../packages/db/test/tenants.ts';
import {
  createFileService,
  createPublicFiles,
  loadFileSettings,
} from '../src/platform/files/index.ts';
import { switchModule } from './modules-on.ts';
import { expectOlderCopyRefused, sending } from './older-copy.ts';
import {
  answer,
  rowsOf,
  startProgrammeApi,
  type Method,
  type Problem,
  type ProgrammeApi,
} from './programme-api.ts';
import { addMember, events, type Member } from './settings-api.ts';
import { expectLooksMissing } from './support.ts';

// An upload is scanned, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const PAGE = '/console/public-page';
const STORIES = '/console/stories';
const SECRET_WORDS = 'TAKEN-AT-51.5-NORTH';

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, check]);
}

/** A 2 by 2 grey picture that says where it was taken. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', Buffer.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 0, 0, 0, 0])),
  chunk('tEXt', Buffer.from(`Comment\0${SECRET_WORDS}`, 'latin1')),
  chunk('IDAT', deflateSync(Buffer.from([0, 120, 130, 0, 140, 150]))),
  chunk('IEND', Buffer.alloc(0)),
]);

interface Picture {
  id: string;
  altText: string;
  showsPeople: boolean;
  consentIds: string[];
  agreed: boolean;
  removedAt: string | null;
  updatedAt: string;
}

interface Story {
  id: string;
  state: string;
  consents: { id: string; personId: string; coversPictures: boolean }[];
  pictures: Picture[];
}

interface Page {
  id: string | null;
  settings: Record<string, unknown>;
  published: boolean;
  hasGrants: boolean;
  figures: { awards: number; stories: number; heldBack: number };
}

interface AwardPage {
  awards: {
    applicationId: string;
    recipient: string | null;
    amountMinor: number | null;
    heldBack: { reason: string } | null;
  }[];
  total: number;
  nextCursor: string | null;
}

interface Funding {
  page: {
    heading: string;
    found: number;
    showsAwards: boolean;
    awards: { recipient: string | null; amountMinor: number | null }[];
  } | null;
}

interface PublicStory {
  id: string;
  title: string;
  pictures: { id: string; altText: string }[];
}

const settings = {
  heading: 'What we fund',
  introduction: 'Synthetic words about synthetic grants.',
  showStories: true,
  showAwards: true,
  showAmounts: true,
  includeIndividuals: false,
  awardsFrom: null,
};

let t: ProgrammeApi;
let analyst: Member;

beforeAll(async () => {
  const files = loadFileSettings(process.env);
  t = await startProgrammeApi('41432', undefined, createFileService(files), (database) => ({
    database,
    publicFiles: createPublicFiles(files),
  }));
  await Promise.all([t.tenantA, t.tenantB].map((tenant) => switchModule(tenant, 'engage')));
  analyst = await addMember(t.tenantA, 'console', 'analyst');
}, 60_000);

afterAll(async () => {
  // Migration 0021's down refuses while a membership holds a wave 1 role.
  await rowsOf(t.tenantA, "UPDATE app.membership SET roles = '{reviewer}' WHERE id = $1", [
    analyst.membershipId,
  ]);
  await t.close();
});

const send = (method: Method, url: string, body?: unknown, member: Member = t.managerA) =>
  t.send(member, method, url, body);
const anyone = (tenant: TestTenant, path: string, headers: Record<string, string> = {}) =>
  t.api.inject({ method: 'GET', url: `/api/public/tenants/${tenant.slug}${path}`, headers });

/** The answer is the one an unknown story, or an unknown funder's page, gets. */
async function looksMissing(outside: Awaited<ReturnType<typeof anyone>>, inPublic = false) {
  expectLooksMissing(
    outside,
    await (inPublic
      ? t.api.inject({ method: 'GET', url: '/api/public/tenants/nobody-at-all/funding' })
      : send('GET', `${STORIES}/${randomUUID()}`)),
  );
}

async function aStory(member: Member = t.managerA, coversPictures = true) {
  const story = await answer<Story>(
    send('POST', STORIES, { title: 'A garden for everyone', body: 'Synthetic words.' }, member),
    201,
  );
  const person = await asMigratorIn(member.tenant.id, (client) => addPerson(client, member.tenant));
  return answer<Story>(
    send(
      'POST',
      `${STORIES}/${story.id}/consents`,
      { personId: person, givenOn: '2026-12-01', givenHow: 'in_writing', coversPictures },
      member,
    ),
  );
}

const uploaded = async (member: Member = t.managerA) =>
  (
    await answer<{ id: string }>(
      t.upload(member, '/console/story-picture-files', 'Garden day.png', PNG),
      201,
    )
  ).id;

const words = (change: object = {}) => ({
  altText: 'Two people planting a tree',
  caption: 'Planting day',
  credit: '',
  usageRight: 'own',
  showsPeople: false,
  consentIds: [],
  ...change,
});

const addPicture = (story: string, fileId: string, change: object = {}, member?: Member) =>
  send('POST', `${STORIES}/${story}/pictures`, { fileId, ...words(change) }, member);

/** A published story with one picture of its one person. */
async function aPublishedStory(member: Member = t.managerA): Promise<Story> {
  const story = await aStory(member);
  const consentIds = story.consents.map(({ id }) => id);
  await answer(
    addPicture(story.id, await uploaded(member), { showsPeople: true, consentIds }, member),
  );
  return answer<Story>(send('POST', `${STORIES}/${story.id}/publish`, undefined, member));
}

const publishPage = async (change: object = {}, member: Member = t.managerA) => {
  await answer(send('PUT', PAGE, { ...settings, ...change }, member));
  return answer<Page>(send('POST', `${PAGE}/publish`, undefined, member));
};

describe('a story’s picture', () => {
  it('loses what the camera hid, is added with its words, and is read back by staff', async () => {
    const story = await aStory();
    const consentIds = story.consents.map(({ id }) => id);
    const fileId = await uploaded();
    const { pictures } = await answer<Story>(
      addPicture(story.id, fileId, { showsPeople: true, consentIds }),
    );
    expect(pictures).toMatchObject([{ showsPeople: true, consentIds, agreed: true }]);
    const id = pictures[0]?.id ?? '';

    const read = await send('GET', `${STORIES}/${story.id}/pictures/${id}`, undefined, analyst);
    expect(read.statusCode).toBe(200);
    expect(read.headers['content-type']).toBe('image/png');
    expect(read.rawPayload.includes(SECRET_WORDS)).toBe(false);

    const added = (await events(t.tenantA, 'engage.story_picture.added')).find(
      (event) => event.entity_id === id,
    );
    expect(added?.actor_id).toBe(t.managerA.membershipId);
    expect(JSON.stringify(added)).not.toContain('planting');
    // The story's history covers its pictures and consents.
    const history = await answer<{ events: { action: string }[] }>(
      send('GET', `${STORIES}/${story.id}/history`),
    );
    expect(history.events.map(({ action }) => action)).toEqual([
      'engage.story_picture.added',
      'engage.story_consent.recorded',
      'engage.story.created',
    ]);
  });

  it('is refused unless it is a picture that can be read', async () => {
    const refusal = async (bytes: Buffer) =>
      (
        await answer<Problem>(
          t.upload(t.managerA, '/console/story-picture-files', 'Garden day.png', bytes),
          400,
        )
      ).detail;
    expect(await refusal(Buffer.from('%PDF-1.7\n'))).toBe(engageRefusals.notAPicture);
    expect(await refusal(PNG.subarray(0, 40))).toBe(engageRefusals.pictureUnreadable);
  });

  it('is added once, by whoever uploaded it, from this funder’s own files', async () => {
    const story = await aStory();
    const file = await uploaded();
    await answer(addPicture(story.id, file));
    const others = await asMigratorIn(t.tenantB.id, (client) =>
      addPictureFile(client, t.tenantB, t.managerB.membershipId),
    );
    for (const fileId of [file, others, randomUUID()]) {
      const refused = await answer<Problem>(addPicture(story.id, fileId), 400);
      expect(refused.detail).toBe(engageRefusals.pictureGone);
    }
    const byAda = await answer<Problem>(addPicture(story.id, await uploaded(), {}, t.ada), 400);
    expect(byAda.detail).toBe(engageRefusals.pictureGone);
  });

  it('names who can be recognised, each of whom agreed to their picture', async () => {
    const story = await aStory(t.managerA, false);
    const other = await aStory();
    const fileId = await uploaded();
    const ask = async (consentIds: string[]) =>
      (await answer<Problem>(addPicture(story.id, fileId, { showsPeople: true, consentIds }), 400))
        .detail;
    expect(await ask([])).toBe(engageRefusals.nameWhoIsShown);
    expect(await ask(other.consents.map(({ id }) => id))).toBe(engageRefusals.notInStory);
    expect(await ask(story.consents.map(({ id }) => id))).toBe(engageRefusals.noPictureConsent);
  });

  it('keeps the consent of everyone it shows until it no longer shows them', async () => {
    const story = await aStory();
    const other = await asMigratorIn(t.tenantA.id, (client) => addPerson(client, t.tenantA));
    const { consents } = await answer<Story>(
      send('POST', `${STORIES}/${story.id}/consents`, {
        personId: other,
        givenOn: '2026-12-01',
        givenHow: 'in_writing',
        coversPictures: true,
      }),
    );
    const consentIds = consents.map(({ id }) => id);
    const shown = { showsPeople: true, consentIds };
    const { pictures } = await answer<Story>(addPicture(story.id, await uploaded(), shown));
    const [gone = '', stays = ''] = consentIds;
    const consent = `${STORIES}/${story.id}/consents/${gone}`;
    const refused = await answer<Problem>(send('DELETE', consent), 409);
    expect(refused.detail).toBe(engageRefusals.consentShown);

    const picture = `${STORIES}/${story.id}/pictures/${pictures[0]?.id ?? ''}`;
    await answer(send('PUT', picture, words({ showsPeople: true, consentIds: [stays] })));
    const after = await answer<Story>(send('DELETE', consent));
    expect(after.consents.map(({ id }) => id)).toEqual([stays]);
    expect(after.pictures).toMatchObject([{ consentIds: [stays], agreed: true }]);
  });

  it('is not changed from a copy somebody has changed since, and keeps who it showed (ADR 0089)', async () => {
    const story = await aStory();
    const consentIds = story.consents.map(({ id }) => id);
    const shown = { showsPeople: true, consentIds };
    const { pictures } = await answer<Story>(addPicture(story.id, await uploaded(), shown));
    const id = pictures[0]?.id ?? '';
    await expectOlderCopyRefused<Story>(sending(t, t.managerA), {
      url: `${STORIES}/${story.id}/pictures/${id}`,
      read: `${STORIES}/${story.id}`,
      bodies: [words(), words({ ...shown, caption: 'Another day' })],
      timeOf: (read) => read.pictures[0]?.updatedAt,
    });
    const recorded = await events(t.tenantA, 'engage.story_picture.changed');
    expect(
      recorded
        .filter((row) => row.entity_id === id)
        .map(({ changes }) => changes['engage.story_picture_person.consent_id']),
    ).toEqual([
      { before: consentIds, after: [] },
      { before: [], after: consentIds },
    ]);
  });

  it('is fixed once its story is published, but can still be taken away', async () => {
    const story = await aPublishedStory();
    const [picture] = story.pictures;
    const path = `${STORIES}/${story.id}/pictures/${picture?.id ?? ''}`;
    const changed = await answer<Problem>(send('PUT', path, words()), 409);
    expect(changed.detail).toBe(engageRefusals.picturesFixed);

    const after = await answer<Story>(send('DELETE', path));
    expect(after.state).toBe('published');
    expect(after.pictures).toMatchObject([{ id: picture?.id }]);
    expect(after.pictures[0]?.removedAt).not.toBeNull();
    await looksMissing(await send('GET', path));
  });

  it('is out of reach of a member who only reads, and of another funder', async () => {
    const story = await aPublishedStory();
    const path = `${STORIES}/${story.id}/pictures/${story.pictures[0]?.id ?? ''}`;
    expect((await send('DELETE', path, undefined, analyst)).statusCode).toBe(403);
    await looksMissing(await send('GET', path, undefined, t.managerB));
    await looksMissing(await send('DELETE', path, undefined, t.managerB));
  });
});

describe('the public page', () => {
  it('shows nothing to anyone until it is published, and nothing of another funder', async () => {
    const before = await answer<Page>(send('GET', PAGE, undefined, t.managerB));
    expect(before).toMatchObject({ id: null, published: false, hasGrants: true });
    expect(await answer(send('GET', `${PAGE}/history`, undefined, t.managerB))).toEqual({
      events: [],
      nextCursor: null,
    });
    const early = await answer<Problem>(
      send('POST', `${PAGE}/publish`, undefined, t.managerB),
      409,
    );
    expect(early.detail).toBe(engageRefusals.pageNotSaved);
    await answer(send('PUT', PAGE, settings, t.managerB));
    expect(await answer<Funding>(anyone(t.tenantB, '/funding'))).toEqual({ page: null });

    const story = await aPublishedStory(t.managerB);
    await looksMissing(await anyone(t.tenantB, '/stories'), true);
    await looksMissing(await anyone(t.tenantB, `/stories/${story.id}`), true);
    await publishPage({}, t.managerB);
    const { stories } = await answer<{ stories: PublicStory[] }>(anyone(t.tenantB, '/stories'));
    expect(stories.map(({ id }) => id)).toEqual([story.id]);
    // The same story by another funder's address is not there.
    await publishPage();
    await looksMissing(await anyone(t.tenantA, `/stories/${story.id}`), true);
  });

  it('answers for an unknown funder, and one without Communications, as if missing', async () => {
    const off = await createTestTenant();
    await looksMissing(await anyone(off, '/funding'), true);
    await looksMissing(await anyone({ ...off, slug: 'no-such-funder' }, '/funding'), true);
  });

  it('lets a browser keep a story’s picture for five minutes, and stops with the story', async () => {
    await publishPage();
    const story = await aPublishedStory();
    const read = await answer<{ heading: string; story: PublicStory }>(
      anyone(t.tenantA, `/stories/${story.id}`),
    );
    expect(read.heading).toBe('What we fund');
    expect(read.story.pictures).toMatchObject([{ altText: 'Two people planting a tree' }]);

    const path = `/stories/${story.id}/pictures/${read.story.pictures[0]?.id ?? ''}`;
    const picture = await anyone(t.tenantA, path);
    expect(picture.statusCode).toBe(200);
    expect(picture.headers).toMatchObject({
      'content-type': 'image/png',
      'content-disposition': 'inline',
      'cache-control': 'public, max-age=300',
      'x-content-type-options': 'nosniff',
    });
    const again = await anyone(t.tenantA, path, {
      'if-none-match': String(picture.headers.etag),
    });
    expect(again.statusCode).toBe(304);

    await answer(send('POST', `${STORIES}/${story.id}/withdraw`));
    await looksMissing(await anyone(t.tenantA, path), true);
    await looksMissing(await anyone(t.tenantA, `/stories/${story.id}`), true);
  });

  it('lists released awards, and leaves out one held back with a reason until it is put back', async () => {
    await publishPage();
    const [award, unreleased] = await asMigratorIn(t.tenantA.id, async (client) => [
      await addAward(client, t.tenantA, { amount_minor: 1_250_000 }),
      await addAward(client, t.tenantA, {}, false),
    ]);
    const listed = async () => (await answer<Funding>(anyone(t.tenantA, '/funding'))).page?.found;
    const shown = await answer<AwardPage>(send('GET', `${PAGE}/awards`));
    expect(shown.awards.map(({ applicationId }) => applicationId)).toEqual([award.application]);
    expect(await listed()).toBe(1);

    const path = `${PAGE}/awards/${award.application}`;
    const reason = 'The family asked for it to stay private';
    expect((await send('POST', `${path}/hold-back`, { reason })).statusCode).toBe(204);
    const twice = await answer<Problem>(send('POST', `${path}/hold-back`, { reason }), 409);
    expect(twice.detail).toBe(engageRefusals.alreadyHeldBack);
    expect(await listed()).toBe(0);
    const held = await answer<AwardPage>(send('GET', `${PAGE}/awards?view=held_back`));
    expect(held).toMatchObject({ total: 1, awards: [{ heldBack: { reason } }] });
    const page = await answer<Page>(send('GET', PAGE));
    expect(page.figures).toMatchObject({ awards: 0, heldBack: 1 });

    // An award nobody has been told about can't be named here, nor another funder's.
    for (const id of [unreleased.application, randomUUID()]) {
      await looksMissing(await send('POST', `${PAGE}/awards/${id}/hold-back`, { reason }));
    }
    await looksMissing(await send('POST', `${path}/hold-back`, { reason }, t.managerB));
    await looksMissing(await send('POST', `${path}/list`, undefined, t.managerB));

    expect((await send('POST', `${path}/list`)).statusCode).toBe(204);
    expect(await listed()).toBe(1);
    const history = await answer<{ events: { action: string }[] }>(send('GET', `${PAGE}/history`));
    expect(history.events.slice(0, 2).map(({ action }) => action)).toEqual([
      'engage.public_page.award_listed',
      'engage.public_page.award_held_back',
    ]);
    // The reason can be confidential, so it is in its row and never in the log.
    const logged = await events(t.tenantA, 'engage.public_page.award_held_back');
    expect(JSON.stringify(logged)).toContain(award.application);
    expect(JSON.stringify(logged)).not.toContain('family');
  });

  it('keeps something to show while it is published, and comes down when staff say', async () => {
    await publishPage();
    const nothing = { ...settings, showStories: false, showAwards: false };
    const refused = await answer<Problem>(send('PUT', PAGE, nothing), 400);
    expect(refused.detail).toBe(engageRefusals.pageShowsNothing);
    await answer(send('POST', `${PAGE}/unpublish`));
    expect(await answer<Funding>(anyone(t.tenantA, '/funding'))).toEqual({ page: null });
  });

  it('is set up only by someone with its own permission', async () => {
    for (const member of [analyst, t.reviewerA]) {
      expect((await send('GET', PAGE, undefined, member)).statusCode).toBe(403);
      expect((await send('PUT', PAGE, settings, member)).statusCode).toBe(403);
      expect((await send('GET', `${PAGE}/awards`, undefined, member)).statusCode).toBe(403);
    }
  });
});

it('counts what needs doing in Communications, over the last twelve months', async () => {
  await aStory();
  const overview = await answer<{
    stories: { drafts: number; ready: number };
    months: { month: string }[];
  }>(send('GET', '/console/communications-overview', undefined, analyst));
  expect(overview.stories.ready).toBeGreaterThan(0);
  expect(overview.stories.drafts).toBeGreaterThanOrEqual(overview.stories.ready);
  expect(overview.months).toHaveLength(12);
  expect(overview.months.at(-1)?.month).toBe(new Date().toISOString().slice(0, 7));
});
