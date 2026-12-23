// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. Defined once, here, so useLoad reads
// again only when the page asks it to.

import { call, ProblemError } from '@pixel-scientists/domain/api';

import {
  estimateAudience,
  getEngageOverview,
  getEvent,
  getMailing,
  getPublicPage,
  getStory,
  listAttendance,
  listEventChoices,
  listEvents,
  listAudienceOptions,
  listMailings,
  listPageAwards,
  listTemplates,
  listStories,
} from '../contracts/index.ts';
import type { AudienceEstimate, Mailing, PageAwardQuery } from '../contracts/index.ts';

export const loadMailings = () => call(listMailings, {});

/** What needs doing; null when it cannot be read, because the lists below it still can. */
export const loadOverview = () => call(getEngageOverview, {}).catch(() => null);

export const loadAudienceOptions = () => call(listAudienceOptions, {});

export const loadTemplates = () => call(listTemplates, {});

/** A new mailing's page: who it can go to, and the templates it can start from. */
export async function loadNewMailing() {
  const [options, { templates }] = await Promise.all([loadAudienceOptions(), loadTemplates()]);
  return { options, templates };
}

export const loadStories = () => call(listStories, {});

export const loadStory = (storyId: string) => call(getStory, { params: { storyId } });

export const loadPublicPage = () => call(getPublicPage, {});

export const loadPageAwards = (query: Partial<PageAwardQuery>) => call(listPageAwards, { query });

export const loadEvents = () => call(listEvents, {});

export const loadEventChoices = () => call(listEventChoices, {});

export const loadEvent = (eventId: string) => call(getEvent, { params: { eventId } });

/** An event with what it could link to, for its edit form. */
export async function loadEventForm(eventId: string) {
  const [event, choices] = await Promise.all([loadEvent(eventId), loadEventChoices()]);
  return { event, choices };
}

/** One person's or one organisation's events; null when they cannot be read. */
export const loadPersonEvents = (person: string) =>
  call(listAttendance, { query: { person } }).catch(() => null);

export const loadOrganisationEvents = (organisation: string) =>
  call(listAttendance, { query: { organisation } }).catch(() => null);

/** A mailing with the lists and segments it could go to, which also name the one it does. */
export async function loadMailingPage(mailingId: string) {
  const [mailing, options] = await Promise.all([
    call(getMailing, { params: { mailingId } }),
    loadAudienceOptions(),
  ]);
  return { mailing, options };
}

export type MailingPageData = Awaited<ReturnType<typeof loadMailingPage>>;

/** Whether a draft says who it goes to and what about, so an estimate can be made. */
export const hasAudience = ({ audience, purpose }: Pick<Mailing, 'audience' | 'purpose'>) =>
  audience !== null && purpose !== null;

/**
 * Who the mailing would reach now. A refusal, such as a list that has been
 * archived, is the answer's `problem`, so the page can say it in place.
 */
export async function loadEstimate(
  mailingId: string,
): Promise<{ estimate: AudienceEstimate } | { problem: string }> {
  try {
    return { estimate: await call(estimateAudience, { params: { mailingId } }) };
  } catch (error) {
    if (error instanceof ProblemError && error.status === 409) return { problem: error.detail };
    throw error;
  }
}
