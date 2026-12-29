// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to. A page's choices travel as the
// address they make, which changes only when a choice does.

import { call } from '@pixel-scientists/domain/api';

import {
  getSettings,
  getFacts,
  getFunder,
  getGap,
  getGapGrid,
  getOpenGrant,
  getOrganisationFunding,
  getOverview,
  listFunders,
  listGapOwners,
  listGaps,
  listOpenGrants,
  listOrganisationGrants,
  listSavedViews,
  listSources,
  listStages,
  listThemes,
  listUnplaced,
  mapViewSchema,
} from '../contracts/index.ts';
import type { FundersQuery, GapsQuery, MapView } from '../contracts/index.ts';

/** Choices as they stand in an address, or none where somebody has edited it into nonsense. */
export function choicesIn(search: string): MapView {
  const read = mapViewSchema.safeParse(Object.fromEntries(new URLSearchParams(search)));
  return read.success ? read.data : {};
}

const page = (cursor: string | undefined) => (cursor === undefined ? {} : { cursor });

export const loadOverview = () => call(getOverview, {});
export const loadThemes = () => call(listThemes, {});
export const loadStages = () => call(listStages, {});
export const loadSettings = () => call(getSettings, {});
export const loadOwners = () => call(listGapOwners, {});
export const loadViews = () => call(listSavedViews, {});
export const loadSources = () => call(listSources, {});
export const loadGrid = (search: string) => {
  const { from, to } = choicesIn(search);
  return call(getGapGrid, { query: { from, to } });
};

export const loadFacts = (search: string) => {
  const { by = 'place', ...choices } = choicesIn(search);
  return call(getFacts, { query: { ...choices, by } });
};

export async function loadGrants(key: string, cursor?: string) {
  const { search, words } = JSON.parse(key) as { search: string; words: string };
  const choices = { ...choicesIn(search) };
  delete choices.by;
  const { grants, ...rest } = await call(listOpenGrants, {
    query: { ...choices, ...(words === '' ? {} : { search: words }), ...page(cursor) },
  });
  return { items: grants, ...rest };
}

export async function loadFunders(key: string, cursor?: string) {
  const { search, words, sort } = JSON.parse(key) as {
    search: string;
    words: string;
    sort: NonNullable<FundersQuery['sort']>;
  };
  const choices = { ...choicesIn(search) };
  delete choices.by;
  const { funders, ...rest } = await call(listFunders, {
    query: { ...choices, sort, ...(words === '' ? {} : { search: words }), ...page(cursor) },
  });
  return { items: funders, ...rest };
}

export const loadFunder = (funderId: string) => call(getFunder, { params: { funderId } });
export const loadGrant = (grantId: string) => call(getOpenGrant, { params: { grantId } });
export const loadGap = (gapId: string) => call(getGap, { params: { gapId } });

export async function loadGaps(state: GapsQuery['state'], cursor?: string) {
  const { gaps, nextCursor } = await call(listGaps, {
    query: { ...(state === undefined ? {} : { state }), ...page(cursor) },
  });
  return { items: gaps, nextCursor };
}

export async function loadUnplaced(_: null, cursor?: string) {
  const { places, ...rest } = await call(listUnplaced, { query: page(cursor) });
  return { items: places, ...rest };
}

export const loadOrganisationFunding = (organisationId: string) =>
  call(getOrganisationFunding, { params: { organisationId } });

export async function loadOrganisationGrants(organisationId: string, cursor?: string) {
  const { grants, nextCursor } = await call(listOrganisationGrants, {
    params: { organisationId },
    query: page(cursor),
  });
  return { items: grants, nextCursor };
}
