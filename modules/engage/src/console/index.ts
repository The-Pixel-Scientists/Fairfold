// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The engage module's staff screens: mailings, who each goes to, sending
// and what became of it, stories with the consent behind them, and events
// with who came. The console opens `/communications` with the
// default export, a page that loads when someone first opens the section;
// `engageConsoleRoutes` adds the pages under it.

import { idSchema } from '@pixel-scientists/domain';
import type { Params, RouteDefinition, SearchSchema } from '@pixel-scientists/ui';

import {
  EVENTS_PATH,
  MAILING_SERVICE_PATH,
  NEW_EVENT_PATH,
  NEW_MAILING_PATH,
  NEW_STORY_PATH,
  PUBLIC_PAGE_PATH,
  STORIES_PATH,
  TEMPLATES_PATH,
} from './paths.ts';

/** Only real ids are the addresses of mailings, so `/communications/new` and typing mistakes never reach them. */
const ids: SearchSchema<Params> = {
  safeParse: (input) =>
    Object.values(input as Params).every((value) => idSchema.safeParse(value).success)
      ? { success: true, data: input as Params }
      : { success: false, error: null },
};

export const engageConsoleRoutes: readonly RouteDefinition[] = [
  {
    path: TEMPLATES_PATH,
    title: 'Mailing templates',
    load: () => import('./TemplatesPage.tsx'),
  },
  {
    path: STORIES_PATH,
    title: 'Stories',
    load: () => import('./StoriesPage.tsx'),
  },
  {
    path: NEW_STORY_PATH,
    title: 'New story',
    load: () => import('./NewStoryPage.tsx'),
  },
  {
    path: '/communications/stories/:storyId',
    title: 'Story',
    named: true,
    params: ids,
    load: () => import('./StoryPage.tsx'),
  },
  {
    path: '/communications/stories/:storyId/edit',
    title: 'Edit story',
    named: true,
    params: ids,
    load: () => import('./EditStoryPage.tsx'),
  },
  {
    path: PUBLIC_PAGE_PATH,
    title: 'Public page',
    load: () => import('./public-page/PublicPagePage.tsx'),
  },
  {
    path: MAILING_SERVICE_PATH,
    title: 'Mailing service',
    load: () => import('./mailing-service/MailingServicePage.tsx'),
  },
  {
    path: EVENTS_PATH,
    title: 'Events',
    load: () => import('./EventsPage.tsx'),
  },
  {
    path: NEW_EVENT_PATH,
    title: 'New event',
    load: () => import('./NewEventPage.tsx'),
  },
  {
    path: '/communications/events/:eventId',
    title: 'Event',
    named: true,
    params: ids,
    load: () => import('./EventPage.tsx'),
  },
  {
    path: '/communications/events/:eventId/edit',
    title: 'Edit event',
    named: true,
    params: ids,
    load: () => import('./EditEventPage.tsx'),
  },
  {
    path: NEW_MAILING_PATH,
    title: 'New mailing',
    load: () => import('./NewMailingPage.tsx'),
  },
  {
    path: '/communications/:mailingId',
    title: 'Mailing',
    named: true,
    params: ids,
    load: () => import('./MailingPage.tsx'),
  },
  {
    path: '/communications/:mailingId/edit',
    title: 'Edit mailing',
    named: true,
    params: ids,
    load: () => import('./EditMailingPage.tsx'),
  },
];

export { OrganisationEventsPanel, PersonEventsPanel } from './EventPanels.tsx';
export { default } from './Landing.tsx';
export { PersonMailingsPanel } from './PersonMailings.tsx';
