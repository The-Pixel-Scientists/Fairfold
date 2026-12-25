// SPDX-License-Identifier: AGPL-3.0-or-later

export const MEMBERSHIP_PATH = '/membership';
export const MEMBERS_PATH = '/membership/members';
export const NEW_MEMBER_PATH = '/membership/members/new';
export const IMPORT_MEMBERS_PATH = '/membership/members/import';
export const APPLICATIONS_PATH = '/membership/applications';
export const MONEY_PATH = '/membership/money';
export const STATEMENT_PATH = '/membership/money/statement';
export const EVENTS_PATH = '/membership/events';
export const NEW_EVENT_PATH = '/membership/events/new';
export const DEVELOPMENT_PATH = '/membership/development';
export const REVIEWS_PATH = '/membership/reviews';
export const NEW_REVIEW_PATH = '/membership/reviews/new';
export const FIGURES_PATH = '/membership/figures';
export const MEMBERSHIP_SETTINGS_PATH = '/membership/settings';

export const memberPath = (id: string) => `${MEMBERS_PATH}/${id}`;
export const memberDevelopmentPath = (id: string, year?: number) =>
  `${memberPath(id)}/development${year === undefined ? '' : `?year=${String(year)}`}`;
export const applicationPath = (id: string) => `${APPLICATIONS_PATH}/${id}`;
export const chargePath = (id: string) => `${MONEY_PATH}/${id}`;
export const eventPath = (id: string) => `${EVENTS_PATH}/${id}`;
export const editEventPath = (id: string) => `${eventPath(id)}/edit`;
export const reviewPath = (id: string) => `${REVIEWS_PATH}/${id}`;

/** Other tools' pages, which the console serves beside these. */
export const crmPersonPath = (personId: string) => `/crm/people/${personId}`;
export const crmOrganisationPath = (organisationId: string) =>
  `/crm/organisations/${organisationId}`;
