// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the public pages read, with no session and no cookie, and the address
// of a story's picture.

import { apiBasePath } from '@pixel-scientists/domain/api';
import {
  getFunding,
  getPublicStory,
  getPublicStoryPicture,
  listPublicStories,
} from '@pixel-scientists/engage/contracts';

import { callApi } from '../api.ts';

const ANONYMOUS = { anonymous: true } as const;

export interface FundingFilters {
  readonly search: string;
  readonly programme: string;
  readonly year: string;
  readonly page: number;
}

export const readFunding = (slug: string, { search, programme, year, page }: FundingFilters) =>
  callApi(
    getFunding,
    {
      params: { slug },
      query: {
        ...(search === '' ? {} : { search }),
        ...(programme === '' ? {} : { programme }),
        ...(year === '' ? {} : { year: Number(year) }),
        ...(page === 1 ? {} : { page }),
      },
    },
    ANONYMOUS,
  );

export const readStories = (slug: string, page: number) =>
  callApi(listPublicStories, { params: { slug }, query: page === 1 ? {} : { page } }, ANONYMOUS);

export const readStory = (slug: string, storyId: string) =>
  callApi(getPublicStory, { params: { slug, storyId } }, ANONYMOUS);

/** Made from ids alone, so nothing in a story can choose where a picture comes from. */
export const pictureSource = (slug: string, storyId: string, pictureId: string): string =>
  `${apiBasePath}${getPublicStoryPicture.path
    .replace(':slug', encodeURIComponent(slug))
    .replace(':storyId', encodeURIComponent(storyId))
    .replace(':pictureId', encodeURIComponent(pictureId))}`;
