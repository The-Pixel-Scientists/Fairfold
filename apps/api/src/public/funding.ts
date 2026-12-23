// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The public page of what a funder funds (#400, ADR 0071): its awards, its
// stories and their pictures. No session is read and no tenant is set on the
// connection. The routes reach the data only through engage's three approved
// functions, each of which finds the tenant from the slug and answers for a
// published page alone. An unknown funder, a suspended one, one without
// Communications and a story the page doesn't show are the same not found.
// A page that isn't published answers with no page, because the portal's
// front page asks whether to offer a link to it.

import { pictureTypes } from '@pixel-scientists/domain/files';
import {
  publicPageRoutes,
  type FundingPage,
  type FundingQuery,
  type PublicStory,
} from '@pixel-scientists/engage/contracts';

import type { ModuleDependencies } from '../modules/types.ts';
import { route, type Route } from '../routes/register.ts';

/** The rows a page of each list has, which the functions keep to. */
const AWARDS = 20;
const STORIES = 12;

type Code = 'ok' | 'off' | 'not_found';

interface StoriesPage {
  readonly heading: string;
  readonly found: number;
  readonly stories: PublicStory[];
}

export function fundingPublicRoutes({
  database,
  publicFiles,
  platform,
}: Pick<ModuleDependencies, 'database' | 'publicFiles' | 'platform'>): Route[] {
  async function funding(slug: string, query: FundingQuery) {
    return database.pool
      .selectFrom((eb) =>
        eb
          .fn<{ code: Code; page: FundingPage | null }>('engage.public_funding', [
            eb.val(slug),
            eb.cast(eb.val(query.programme ?? null), 'uuid'),
            eb.cast(eb.val(query.year ?? null), 'integer'),
            eb.cast(eb.val(query.search ?? null), 'text'),
            eb.cast(eb.val((query.page - 1) * AWARDS), 'integer'),
          ])
          .as('found'),
      )
      .selectAll()
      .executeTakeFirst();
  }

  /** The published stories from one on, or the one asked for. */
  async function stories(slug: string, storyId: string | null, page: number): Promise<StoriesPage> {
    const row = await database.pool
      .selectFrom((eb) =>
        eb
          .fn<{ code: Code; page: StoriesPage | null }>('engage.public_stories', [
            eb.val(slug),
            eb.cast(eb.val(storyId), 'uuid'),
            eb.cast(eb.val((page - 1) * STORIES), 'integer'),
          ])
          .as('found'),
      )
      .selectAll()
      .executeTakeFirst();
    if (row?.code !== 'ok' || row.page === null) throw platform.notFound();
    return {
      ...row.page,
      // PostgreSQL writes a time in JSON with an offset, and the contract's times end in Z.
      stories: row.page.stories.map((story) => ({
        ...story,
        publishedAt: new Date(story.publishedAt).toISOString(),
      })),
    };
  }

  return [
    route(publicPageRoutes.getFunding, async ({ input }) => {
      const found = await funding(input.params.slug, input.query);
      if (found === undefined || found.code === 'not_found') throw platform.notFound();
      return { page: found.page };
    }),
    route(publicPageRoutes.listPublicStories, ({ input }) =>
      stories(input.params.slug, null, input.query.page),
    ),
    route(publicPageRoutes.getPublicStory, async ({ input }) => {
      const { heading, stories: found } = await stories(input.params.slug, input.params.storyId, 1);
      const [story] = found;
      if (story === undefined) throw platform.notFound();
      return { heading, story };
    }),
    route(publicPageRoutes.getPublicStoryPicture, async ({ input }) => {
      const { slug, storyId, pictureId } = input.params;
      const row = await database.pool
        .selectFrom((eb) =>
          eb
            .fn<{
              storage_key: string;
              content_type: string;
              size_bytes: string;
              sha256: Buffer;
            }>('engage.public_story_picture', [
              eb.val(slug),
              eb.cast(eb.val(storyId), 'uuid'),
              eb.cast(eb.val(pictureId), 'uuid'),
            ])
            .as('found'),
        )
        .selectAll()
        .executeTakeFirst();
      const type = pictureTypes.find((candidate) => candidate === row?.content_type);
      if (row === undefined || type === undefined) throw platform.notFound();
      const body = await publicFiles.read({
        storageKey: row.storage_key,
        bytes: Number(row.size_bytes),
        sha256: row.sha256,
      });
      if (body === null) throw platform.notFound();
      return { type, body, headers: { 'content-disposition': 'inline' } };
    }),
  ];
}
