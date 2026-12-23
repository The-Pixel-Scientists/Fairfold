// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which stories the public can read now: published, with at least one
// person recorded, everyone's consent holding, and everyone still on the
// shared record. engage.public_stories() applies the same rule for the
// public page (ADR 0071).

import { engageDb, type EngageDependencies, type Tx } from './context.ts';

interface StoryPeople {
  readonly id: string;
  readonly state: string;
  readonly people: readonly { personId: string; withdrawn: boolean; coversPictures: boolean }[];
}

/** Each draft and published story with who is recorded against it. */
export async function storyPeople(tx: Tx): Promise<StoryPeople[]> {
  const db = engageDb(tx);
  const stories = await db
    .selectFrom('engage.story')
    .select(['id', 'state'])
    .where('state', '<>', 'withdrawn')
    .execute();
  const consents = await db
    .selectFrom('engage.story_consent')
    .select(['story_id', 'person_id', 'withdrawn_on', 'covers_pictures'])
    .execute();
  const byStory = new Map<string, StoryPeople['people'][number][]>();
  for (const consent of consents) {
    const people = byStory.get(consent.story_id) ?? [];
    people.push({
      personId: consent.person_id,
      withdrawn: consent.withdrawn_on !== null,
      coversPictures: consent.covers_pictures,
    });
    byStory.set(consent.story_id, people);
  }
  return stories.map((story) => ({ ...story, people: byStory.get(story.id) ?? [] }));
}

/** The stories in this state whose people all have consent that holds. */
export async function agreedStories(
  tx: Tx,
  deps: Pick<EngageDependencies, 'people'>,
  state: 'draft' | 'published',
): Promise<StoryPeople[]> {
  const stories = (await storyPeople(tx)).filter((story) => story.state === state);
  const labels = await deps.people(tx, [
    ...new Set(stories.flatMap(({ people }) => people.map(({ personId }) => personId))),
  ]);
  return stories.filter(
    ({ people }) =>
      people.length > 0 &&
      people.every(
        ({ personId, withdrawn }) => !withdrawn && labels.get(personId)?.current === true,
      ),
  );
}

export const countLiveStories = async (
  tx: Tx,
  deps: Pick<EngageDependencies, 'people'>,
): Promise<number> => (await agreedStories(tx, deps, 'published')).length;
