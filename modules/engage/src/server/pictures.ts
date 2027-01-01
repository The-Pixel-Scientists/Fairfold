// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The handlers for pictures in stories (#400, ADR 0071). A picture is
// uploaded first: whatever the camera hid in the file is taken out before
// the file service scans and stores it (ADR 0047). It is then added to a
// draft with the words that say what it shows, why the funder may use it,
// and the consents of the people who can be recognised, each of whom agreed
// to their picture and not only to the words. A picture can be taken away
// from a published story, which deletes its file and keeps the record.

import {
  cleanPicture,
  fileRefusalMessages,
  pictureTypes,
  type FileView,
} from '@pixel-scientists/domain/files';

import type { PictureChange, PictureInput, Story, StoryPicture } from '../contracts/index.ts';
import { engageRefusals, MAX_PICTURE_BYTES, MAX_STORY_PICTURES } from '../contracts/index.ts';
import {
  changesTo,
  engageDb,
  iso,
  type Args,
  type ConsentRow,
  type EngageDependencies,
  type PersonLabel,
  type PictureParams,
  type StoryParams,
  type StoryRow,
  type Tx,
} from './context.ts';

const pictureColumns = [
  'id',
  'story_id',
  'file_id',
  'alt_text',
  'caption',
  'credit',
  'usage_right',
  'shows_people',
  'removed_at',
  'updated_at',
] as const;

/** Whether a consent covers the person's picture and still holds. */
const agrees = (
  consent: ConsentRow | undefined,
  people: ReadonlyMap<string, PersonLabel>,
): boolean =>
  consent?.covers_pictures === true &&
  consent.withdrawn_on === null &&
  people.get(consent.person_id)?.current === true;

/** A story's pictures in the order they were added, with whether everyone shown agrees. */
export async function picturesOf(
  tx: Tx,
  storyId: string,
  consents: readonly ConsentRow[],
  people: ReadonlyMap<string, PersonLabel>,
): Promise<StoryPicture[]> {
  const db = engageDb(tx);
  const rows = await db
    .selectFrom('engage.story_picture')
    .select([...pictureColumns])
    .where('story_id', '=', storyId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  if (rows.length === 0) return [];
  const shown = await db
    .selectFrom('engage.story_picture_person')
    .select(['picture_id', 'consent_id'])
    .where('story_id', '=', storyId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  const byId = new Map(consents.map((consent) => [consent.id, consent]));
  return rows.map((row) => {
    const consentIds = shown.flatMap((link) =>
      link.picture_id === row.id ? [link.consent_id] : [],
    );
    return {
      id: row.id,
      altText: row.alt_text,
      caption: row.caption ?? '',
      credit: row.credit ?? '',
      usageRight: row.usage_right as StoryPicture['usageRight'],
      showsPeople: row.shows_people,
      consentIds,
      agreed:
        !row.shows_people ||
        (consentIds.length > 0 && consentIds.every((id) => agrees(byId.get(id), people))),
      removedAt: row.removed_at === null ? null : iso(row.removed_at),
      updatedAt: iso(row.updated_at),
    };
  });
}

/** What the story handlers lend this file. */
export interface StoryReads {
  /** The story, locked, or a refusal once it is no longer a draft. */
  draft(tx: Tx, storyId: string, refusal: string): Promise<StoryRow>;
  read(tx: Tx, storyId: string, lock?: boolean): Promise<StoryRow>;
  toStory(tx: Tx, row: StoryRow): Promise<Story>;
  consents(tx: Tx, storyId: string): Promise<readonly ConsentRow[]>;
}

const orNull = (text: string): string | null => (text === '' ? null : text);

export function pictureHandlers(deps: EngageDependencies, stories: StoryReads) {
  const field = (name: string, message: string): Error =>
    deps.refuse(400, message, [{ field: `body.${name}`, message }]);

  async function uploadStoryPicture({
    context,
    input,
  }: Args<{ body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const refuse = (message: string) => deps.refuse(400, message, [{ field: 'body', message }]);
    const clean = cleanPicture(input.body.bytes);
    if (!clean.ok) {
      throw refuse(
        {
          type: engageRefusals.notAPicture,
          unreadable: engageRefusals.pictureUnreadable,
          too_wide: engageRefusals.pictureTooWide,
        }[clean.reason],
      );
    }
    if (clean.bytes.length > MAX_PICTURE_BYTES) throw refuse(engageRefusals.pictureTooHeavy);
    const stored = await context.files.store({
      name: input.body.name,
      bytes: clean.bytes,
      allowedTypes: pictureTypes,
      maxBytes: MAX_PICTURE_BYTES,
    });
    if ('refusal' in stored) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[stored.refusal];
      context.afterCommit(() => Promise.reject(refuse(message)));
      return undefined as never;
    }
    return stored.file;
  }

  /** The file a replayed upload stored, while it is still clean and kept. */
  async function replayStoryPicture(tx: Tx, fileId: string): Promise<FileView | undefined> {
    const row = await engageDb(tx)
      .selectFrom('app.file')
      .select(['id', 'name', 'content_type', 'size_bytes', 'created_at'])
      .where('id', '=', fileId)
      .where('scan_state', '=', 'clean')
      .where('erased_at', 'is', null)
      .executeTakeFirst();
    const type = pictureTypes.find((candidate) => candidate === row?.content_type);
    if (row === undefined || type === undefined) return undefined;
    return {
      id: row.id,
      name: row.name,
      type,
      bytes: Number(row.size_bytes),
      uploadedAt: iso(row.created_at),
    };
  }

  /** The consents of the people shown, each this story's own and each covering their picture. */
  async function peopleShown(
    tx: Tx,
    storyId: string,
    input: PictureChange,
  ): Promise<readonly string[]> {
    if (!input.showsPeople) return [];
    const ids = [...new Set(input.consentIds)];
    if (ids.length === 0) throw field('consentIds', engageRefusals.nameWhoIsShown);
    const consents = await stories.consents(tx, storyId);
    const chosen = ids.map((id) => consents.find((consent) => consent.id === id));
    if (chosen.includes(undefined)) throw field('consentIds', engageRefusals.notInStory);
    const people = await deps.people(
      tx,
      consents.map((consent) => consent.person_id),
    );
    if (!chosen.every((consent) => agrees(consent, people))) {
      throw field('consentIds', engageRefusals.noPictureConsent);
    }
    return ids;
  }

  async function savePeople(tx: Tx, storyId: string, pictureId: string, ids: readonly string[]) {
    if (ids.length === 0) return;
    await engageDb(tx)
      .insertInto('engage.story_picture_person')
      .values((eb) =>
        ids.map((id) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          story_id: storyId,
          picture_id: pictureId,
          consent_id: id,
        })),
      )
      .execute();
  }

  async function readPicture(tx: Tx, { storyId, pictureId }: PictureParams['params']) {
    const row = await engageDb(tx)
      .selectFrom('engage.story_picture')
      .select([...pictureColumns])
      .where('id', '=', pictureId)
      .where('story_id', '=', storyId)
      .where('file_id', 'is not', null)
      .executeTakeFirst();
    if (row === undefined || row.file_id === null) throw deps.notFound();
    return { ...row, file_id: row.file_id };
  }

  async function addStoryPicture({
    tx,
    context,
    input,
  }: Args<StoryParams & { body: PictureInput }>): Promise<Story> {
    const { storyId } = input.params;
    const { body } = input;
    const story = await stories.draft(tx, storyId, engageRefusals.picturesFixed);
    const db = engageDb(tx);
    const { pictures } = await db
      .selectFrom('engage.story_picture')
      .select((eb) => eb.fn.countAll<string>().as('pictures'))
      .where('story_id', '=', storyId)
      .executeTakeFirstOrThrow();
    if (Number(pictures) >= MAX_STORY_PICTURES) {
      throw deps.refuse(409, engageRefusals.tooManyPictures);
    }
    const file = await db
      .selectFrom('app.file')
      .select('id')
      .where('id', '=', body.fileId)
      .where('content_type', 'in', [...pictureTypes])
      .where('scan_state', '=', 'clean')
      .where('linked_at', 'is', null)
      .where('erased_at', 'is', null)
      // Only the member who uploaded a file can put it in a story.
      .where('created_by', '=', context.membership.id)
      .forUpdate()
      .executeTakeFirst();
    if (file === undefined) throw field('fileId', engageRefusals.pictureGone);
    const shown = await peopleShown(tx, storyId, body);
    const { id } = await db
      .insertInto('engage.story_picture')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        story_id: storyId,
        file_id: body.fileId,
        alt_text: body.altText,
        caption: orNull(body.caption),
        credit: orNull(body.credit),
        usage_right: body.usageRight,
        shows_people: body.showsPeople,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await savePeople(tx, storyId, id, shown);
    await context.audit.record({
      action: 'engage.story_picture.added',
      entityId: id,
      changes: {
        'engage.story_picture.usage_right': { after: body.usageRight },
        'engage.story_picture.shows_people': { after: body.showsPeople },
      },
    });
    return stories.toStory(tx, story);
  }

  async function updateStoryPicture({
    tx,
    context,
    input,
  }: Args<PictureParams & { body: PictureChange }>): Promise<Story> {
    const { storyId, pictureId } = input.params;
    const { body } = input;
    const story = await stories.draft(tx, storyId, engageRefusals.picturesFixed);
    const before = await readPicture(tx, input.params);
    const shown = await peopleShown(tx, storyId, body);
    const next = {
      alt_text: body.altText,
      caption: orNull(body.caption),
      credit: orNull(body.credit),
      usage_right: body.usageRight,
      shows_people: body.showsPeople,
    };
    const db = engageDb(tx);
    await db
      .updateTable('engage.story_picture')
      .set({ ...next, updated_by: context.membership.id })
      .where('id', '=', pictureId)
      .execute();
    const named = await db
      .deleteFrom('engage.story_picture_person')
      .where('picture_id', '=', pictureId)
      .returning('consent_id')
      .execute();
    await savePeople(tx, storyId, pictureId, shown);
    const { changes, earlier } = changesTo('engage.story_picture', { ...before }, next, {
      words: ['alt_text', 'caption', 'credit'],
    });
    const people = {
      before: named.map((person) => person.consent_id).sort(),
      after: [...shown].sort(),
    };
    await context.audit.record({
      action: 'engage.story_picture.changed',
      entityId: pictureId,
      changes: {
        ...changes,
        ...(people.before.join() === people.after.join()
          ? {}
          : { 'engage.story_picture_person.consent_id': people }),
      },
      earlier,
    });
    return stories.toStory(tx, story);
  }

  async function removeStoryPicture({ tx, context, input }: Args<PictureParams>): Promise<Story> {
    const { storyId, pictureId } = input.params;
    const story = await stories.read(tx, storyId, true);
    await readPicture(tx, input.params);
    await context.audit.record({
      action: 'engage.story_picture.removed',
      entityId: pictureId,
      changes: { 'engage.story_picture.story_id': { before: storyId } },
    });
    const db = engageDb(tx);
    if (story.state === 'draft') {
      await db.deleteFrom('engage.story_picture').where('id', '=', pictureId).execute();
    } else {
      // What was published stays on record without the file, which is deleted.
      await db
        .updateTable('engage.story_picture')
        .set({ file_id: null, updated_by: context.membership.id })
        .where('id', '=', pictureId)
        .execute();
    }
    return stories.toStory(tx, story);
  }

  async function getStoryPicture({ tx, context, input }: Args<PictureParams>) {
    const { file_id } = await readPicture(tx, input.params);
    // The story's page shows it, so opening the page is not a download.
    const { type, ...file } = await context.files.send(file_id, { audit: false });
    const picture = pictureTypes.find((candidate) => candidate === type);
    if (picture === undefined) throw deps.notFound();
    return { ...file, type: picture };
  }

  return {
    uploadStoryPicture,
    addStoryPicture,
    updateStoryPicture,
    removeStoryPicture,
    getStoryPicture,
    replayStoryPicture,
  };
}
