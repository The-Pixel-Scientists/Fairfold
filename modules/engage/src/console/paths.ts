// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the engage pages, inside the funder's address.

export const ENGAGE_PATH = '/communications';
export const NEW_MAILING_PATH = '/communications/new';

export const mailingPath = (mailingId: string) => `/communications/${mailingId}`;
export const editMailingPath = (mailingId: string) => `/communications/${mailingId}/edit`;

export const TEMPLATES_PATH = '/communications/templates';

export const STORIES_PATH = '/communications/stories';
export const NEW_STORY_PATH = '/communications/stories/new';

export const storyPath = (storyId: string) => `/communications/stories/${storyId}`;
export const editStoryPath = (storyId: string) => `/communications/stories/${storyId}/edit`;

export const PUBLIC_PAGE_PATH = '/communications/public-page';

export const MAILING_SERVICE_PATH = '/communications/mailing-service';

export const EVENTS_PATH = '/communications/events';
export const NEW_EVENT_PATH = '/communications/events/new';

export const eventPath = (eventId: string) => `/communications/events/${eventId}`;
export const editEventPath = (eventId: string) => `/communications/events/${eventId}/edit`;

/** Other tools' pages an event links to. */
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;
export const crmOrganisationPath = (organisationId: string) =>
  `/crm/organisations/${organisationId}`;
export const programmePagePath = (programmeId: string) => `/programmes/${programmeId}`;
export const formPagePath = (formId: string) => `/forms/${formId}`;
