// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The handlers for stories and the consent behind them. A story is written
// and changed as a draft, consent is recorded against it for each person in
// it, and it is published only while every person recorded has consent that
// holds and is still on the shared record. Withdrawing a consent takes a
// published story down in the same transaction. Its pictures are handled in
// pictures.ts. Audit events name the
// story or the consent and the fields changed, never a story's words.

import type {
  ConsentEndInput,
  ConsentInput,
  PublishedStories,
  Story,
  StoryConsent,
  StoryEnding,
  StoryInput,
  StoryList,
  StorySummary,
} from '../contracts/index.ts';
import { MAX_STORY_PEOPLE, engageRefusals } from '../contracts/index.ts';
import {
  changesTo,
  engageDb,
  iso,
  type Args,
  type ConsentParams,
  type ConsentRow,
  type EngageDependencies,
  type PersonLabel,
  type StoryParams,
  type StoryRow,
  type Tx,
} from './context.ts';
import { pictureHandlers, picturesOf } from './pictures.ts';

/** The most stories a list answers. */
const LISTED = 500;

const storyColumns = [
  'id',
  'title',
  'body',
  'state',
  'published_at',
  'withdrawn_at',
  'withdrawal_reason',
  'created_at',
  'updated_at',
] as const;

const consentColumns = [
  'id',
  'story_id',
  'person_id',
  'given_on',
  'given_how',
  'covers_pictures',
  'withdrawn_on',
  'withdrawal_reason',
] as const;

/** A stored date as YYYY-MM-DD. */
const day = (value: string | Date): string =>
  value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);

/** A consent holds while it is not withdrawn and its person is still on record. */
const holds = (row: ConsentRow, person: PersonLabel | undefined): boolean =>
  row.withdrawn_on === null && person?.current === true;

async function consentsOf(tx: Tx, storyIds: readonly string[]): Promise<ConsentRow[]> {
  if (storyIds.length === 0) return [];
  return engageDb(tx)
    .selectFrom('engage.story_consent')
    .select([...consentColumns])
    .where('story_id', 'in', [...storyIds])
    .orderBy('given_on')
    .orderBy('id')
    .execute();
}

export function storyHandlers(deps: EngageDependencies) {
  const field = (name: string, message: string): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);

  async function readRow(tx: Tx, storyId: string, lock = false): Promise<StoryRow> {
    const query = engageDb(tx)
      .selectFrom('engage.story')
      .select([...storyColumns])
      .where('id', '=', storyId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function peopleOf(tx: Tx, consents: readonly ConsentRow[]) {
    return deps.people(
      tx,
      consents.map((row) => row.person_id),
    );
  }

  function summary(
    row: StoryRow,
    consents: readonly ConsentRow[],
    people: ReadonlyMap<string, PersonLabel>,
  ): StorySummary {
    return {
      id: row.id,
      title: row.title,
      state: row.state as StorySummary['state'],
      people: consents.length,
      consenting: consents.filter((consent) => holds(consent, people.get(consent.person_id)))
        .length,
      publishedAt: row.published_at === null ? null : iso(row.published_at),
      withdrawnAt: row.withdrawn_at === null ? null : iso(row.withdrawn_at),
      withdrawalReason: row.withdrawal_reason as StoryEnding | null,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
  }

  async function toStory(tx: Tx, row: StoryRow): Promise<Story> {
    const consents = await consentsOf(tx, [row.id]);
    const people = await peopleOf(tx, consents);
    return {
      ...summary(row, consents, people),
      body: row.body,
      consents: consents.map((consent): StoryConsent => ({
        id: consent.id,
        personId: consent.person_id,
        personName: people.get(consent.person_id)?.name ?? null,
        current: people.get(consent.person_id)?.current === true,
        givenOn: day(consent.given_on),
        givenHow: consent.given_how as StoryConsent['givenHow'],
        coversPictures: consent.covers_pictures,
        withdrawnOn: consent.withdrawn_on === null ? null : day(consent.withdrawn_on),
        withdrawalReason: consent.withdrawal_reason as StoryConsent['withdrawalReason'],
      })),
      pictures: await picturesOf(tx, row.id, consents, people),
    };
  }

  async function readConsent(tx: Tx, { storyId, consentId }: ConsentParams['params']) {
    const row = await engageDb(tx)
      .selectFrom('engage.story_consent')
      .select([...consentColumns])
      .where('id', '=', consentId)
      .where('story_id', '=', storyId)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row as ConsentRow;
  }

  async function listStories({ tx }: Args<unknown>): Promise<StoryList> {
    // One more than a list holds, to know whether it is cut short.
    const found = (await engageDb(tx)
      .selectFrom('engage.story')
      .select([...storyColumns])
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .limit(LISTED + 1)
      .execute()) as StoryRow[];
    const rows = found.slice(0, LISTED);
    const consents = await consentsOf(
      tx,
      rows.map((row) => row.id),
    );
    const people = await peopleOf(tx, consents);
    return {
      stories: rows.map((row) =>
        summary(
          row,
          consents.filter((consent) => consent.story_id === row.id),
          people,
        ),
      ),
      truncated: found.length > LISTED,
    };
  }

  /** Published stories whose every consent still holds: one whose person has gone is left out. */
  async function listPublishedStories({ tx }: Args<unknown>): Promise<PublishedStories> {
    const rows = (await engageDb(tx)
      .selectFrom('engage.story')
      .select([...storyColumns])
      .where('state', '=', 'published')
      .orderBy('published_at', 'desc')
      .orderBy('id')
      .limit(LISTED)
      .execute()) as StoryRow[];
    const consents = await consentsOf(
      tx,
      rows.map((row) => row.id),
    );
    const people = await peopleOf(tx, consents);
    return {
      stories: rows.flatMap((row) => {
        const own = consents.filter((consent) => consent.story_id === row.id);
        const live =
          own.length > 0 && own.every((consent) => holds(consent, people.get(consent.person_id)));
        return live && row.published_at !== null
          ? [{ id: row.id, title: row.title, body: row.body, publishedAt: iso(row.published_at) }]
          : [];
      }),
    };
  }

  async function getStory({ tx, input }: Args<StoryParams>): Promise<Story> {
    return toStory(tx, await readRow(tx, input.params.storyId));
  }

  async function createStory({ tx, context, input }: Args<{ body: StoryInput }>): Promise<Story> {
    const row = (await engageDb(tx)
      .insertInto('engage.story')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        title: input.body.title,
        body: input.body.body,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning([...storyColumns])
      .executeTakeFirstOrThrow()) as StoryRow;
    await context.audit.record({ action: 'engage.story.created', entityId: row.id });
    return toStory(tx, row);
  }

  async function draft(tx: Tx, storyId: string, refusal: string): Promise<StoryRow> {
    const row = await readRow(tx, storyId, true);
    if (row.state !== 'draft') throw deps.refuse(409, refusal);
    return row;
  }

  async function updateStory({
    tx,
    context,
    input,
  }: Args<StoryParams & { body: StoryInput }>): Promise<Story> {
    const { storyId } = input.params;
    const before = await draft(tx, storyId, engageRefusals.storyNotDraft);
    const { title, body } = input.body;
    const changed = changesTo(
      'engage.story',
      { ...before },
      { title, body },
      { words: ['title', 'body'] },
    );
    if (Object.keys(changed.changes).length === 0) return toStory(tx, before);
    const row = (await engageDb(tx)
      .updateTable('engage.story')
      .set({ title: input.body.title, body: input.body.body, updated_by: context.membership.id })
      .where('id', '=', storyId)
      .returning([...storyColumns])
      .executeTakeFirstOrThrow()) as StoryRow;
    await context.audit.record({
      action: 'engage.story.changed',
      entityId: storyId,
      ...changed,
    });
    return toStory(tx, row);
  }

  async function removeStory({ tx, context, input }: Args<StoryParams>): Promise<undefined> {
    const { storyId } = input.params;
    await draft(tx, storyId, engageRefusals.storyNotDraft);
    // A draft's consents go with it, each recorded first so its person's log shows it.
    for (const consent of await consentsOf(tx, [storyId])) {
      await context.audit.record({ action: 'engage.story_consent.removed', entityId: consent.id });
    }
    await engageDb(tx).deleteFrom('engage.story').where('id', '=', storyId).execute();
    await context.audit.record({ action: 'engage.story.removed', entityId: storyId });
    return undefined;
  }

  async function addStoryConsent({
    tx,
    context,
    input,
  }: Args<StoryParams & { body: ConsentInput }>): Promise<Story> {
    const { storyId } = input.params;
    const { personId, givenOn, givenHow, coversPictures = false } = input.body;
    const story = await draft(tx, storyId, engageRefusals.storyPublished);
    const person = (await deps.people(tx, [personId])).get(personId);
    if (person?.current !== true) throw field('personId', engageRefusals.noPerson);
    const existing = await consentsOf(tx, [storyId]);
    if (existing.some((consent) => consent.person_id === personId)) {
      throw field('personId', engageRefusals.alreadyInStory);
    }
    if (existing.length >= MAX_STORY_PEOPLE) throw deps.refuse(409, engageRefusals.tooManyPeople);
    const { id } = await engageDb(tx)
      .insertInto('engage.story_consent')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        story_id: storyId,
        person_id: personId,
        given_on: givenOn,
        given_how: givenHow,
        covers_pictures: coversPictures,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'engage.story_consent.recorded',
      entityId: id,
      changes: { 'engage.story_consent.covers_pictures': { after: coversPictures } },
    });
    return toStory(tx, story);
  }

  async function removeStoryConsent({ tx, context, input }: Args<ConsentParams>): Promise<Story> {
    const story = await draft(tx, input.params.storyId, engageRefusals.storyPublished);
    const consent = await readConsent(tx, input.params);
    const shown = await engageDb(tx)
      .selectFrom('engage.story_picture_person')
      .select('id')
      .where('consent_id', '=', consent.id)
      .executeTakeFirst();
    if (shown !== undefined) throw deps.refuse(409, engageRefusals.consentShown);
    await context.audit.record({
      action: 'engage.story_consent.removed',
      entityId: consent.id,
      changes: { 'engage.story_consent.story_id': { before: story.id } },
    });
    await engageDb(tx).deleteFrom('engage.story_consent').where('id', '=', consent.id).execute();
    return toStory(tx, story);
  }

  async function takeDown(
    tx: Tx,
    context: Args<unknown>['context'],
    storyId: string,
    reason: StoryEnding,
  ): Promise<StoryRow> {
    const row = (await engageDb(tx)
      .updateTable('engage.story')
      .set({
        state: 'withdrawn',
        withdrawn_by: context.membership.id,
        withdrawal_reason: reason,
        updated_by: context.membership.id,
      })
      .where('id', '=', storyId)
      .returning([...storyColumns])
      .executeTakeFirstOrThrow()) as StoryRow;
    await context.audit.record({
      action: 'engage.story.withdrawn',
      entityId: storyId,
      changes: { 'engage.story.withdrawal_reason': { after: reason } },
    });
    return row;
  }

  async function withdrawStoryConsent({
    tx,
    context,
    input,
  }: Args<ConsentParams & { body: ConsentEndInput }>): Promise<Story> {
    const { storyId } = input.params;
    let story = await readRow(tx, storyId, true);
    const consent = await readConsent(tx, input.params);
    if (consent.withdrawn_on !== null) throw deps.refuse(409, engageRefusals.consentEnded);
    if (input.body.withdrawnOn < day(consent.given_on)) {
      throw field('withdrawnOn', engageRefusals.consentBefore);
    }
    await engageDb(tx)
      .updateTable('engage.story_consent')
      .set({
        withdrawn_on: input.body.withdrawnOn,
        withdrawal_reason: input.body.reason,
        updated_by: context.membership.id,
      })
      .where('id', '=', consent.id)
      .execute();
    await context.audit.record({
      action: 'engage.story_consent.withdrawn',
      entityId: consent.id,
      changes: { 'engage.story_consent.withdrawal_reason': { after: input.body.reason } },
    });
    if (story.state === 'published') {
      story = await takeDown(tx, context, storyId, 'consent_withdrawn');
    }
    return toStory(tx, story);
  }

  async function publishStory({ tx, context, input }: Args<StoryParams>): Promise<Story> {
    const { storyId } = input.params;
    await draft(tx, storyId, engageRefusals.storyNotDraft);
    const consents = await consentsOf(tx, [storyId]);
    if (consents.length === 0) throw deps.refuse(409, engageRefusals.noConsent);
    const people = await peopleOf(tx, consents);
    if (!consents.every((consent) => holds(consent, people.get(consent.person_id)))) {
      throw deps.refuse(409, engageRefusals.consentLapsed);
    }
    if ((await picturesOf(tx, storyId, consents, people)).some((picture) => !picture.agreed)) {
      throw deps.refuse(409, engageRefusals.pictureNotAgreed);
    }
    const row = (await engageDb(tx)
      .updateTable('engage.story')
      .set({
        state: 'published',
        published_by: context.membership.id,
        updated_by: context.membership.id,
      })
      .where('id', '=', storyId)
      .returning([...storyColumns])
      .executeTakeFirstOrThrow()) as StoryRow;
    await context.audit.record({ action: 'engage.story.published', entityId: storyId });
    return toStory(tx, row);
  }

  async function withdrawStory({ tx, context, input }: Args<StoryParams>): Promise<Story> {
    const { storyId } = input.params;
    const before = await readRow(tx, storyId, true);
    if (before.state !== 'published') throw deps.refuse(409, engageRefusals.notPublished);
    return toStory(tx, await takeDown(tx, context, storyId, 'staff_decision'));
  }

  const pictures = pictureHandlers(deps, {
    draft,
    read: readRow,
    toStory,
    consents: (tx, storyId) => consentsOf(tx, [storyId]),
  });

  return {
    ...pictures,
    listStories,
    listPublishedStories,
    getStory,
    createStory,
    updateStory,
    removeStory,
    addStoryConsent,
    removeStoryConsent,
    withdrawStoryConsent,
    publishStory,
    withdrawStory,
  };
}
