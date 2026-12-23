// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The funder's page of what it funds, for anyone (ADR 0071). Its code loads
// when someone opens it: most people come to the portal to apply.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import { FUNDED_STORIES_PATH, FUNDED_STORY_PATH, WHAT_WE_FUND_PATH } from '../paths.ts';

/** Only a real id is a story's address. */
const storyParams: SearchSchema<Params> = {
  safeParse: (input) =>
    idSchema.safeParse((input as Params)['storyId']).success
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const fundingRoutes: readonly RouteDefinition[] = [
  { path: WHAT_WE_FUND_PATH, title: 'What we fund', load: () => import('./FundingPage.tsx') },
  { path: FUNDED_STORIES_PATH, title: 'Stories', load: () => import('./StoriesPage.tsx') },
  {
    path: FUNDED_STORY_PATH,
    title: 'Story',
    params: storyParams,
    load: () => import('./StoryPage.tsx'),
  },
];
