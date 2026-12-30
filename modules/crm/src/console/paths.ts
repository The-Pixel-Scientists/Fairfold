// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the crm pages, inside the funder's address.

export const CRM_PATH = '/crm';

export const organisationPath = (organisationId: string) => `/crm/organisations/${organisationId}`;
export const personPath = (personId: string) => `/crm/people/${personId}`;

export const RELATIONSHIPS_PATH = '/crm/relationships';
export const REACHED_PATH = '/crm/relationships/organisations';

export const DUPLICATES_PATH = '/crm/duplicates';
export const LISTS_PATH = '/crm/lists';
export const SEGMENTS_PATH = '/crm/segments';

export const comparePath = (kind: 'organisation' | 'person', partyId: string, otherId: string) =>
  `/crm/duplicates/${kind}/${partyId}/${otherId}`;
export const listPath = (listId: string) => `/crm/lists/${listId}`;
export const segmentPath = (segmentId: string) => `/crm/segments/${segmentId}`;
export const START_IMPORT_PATH = '/crm/import';
export const ADD_ORGANISATION_PATH = '/crm/add-organisation';
export const ADD_PERSON_PATH = '/crm/add-person';
export const importPath = (importId: string) => `/crm/imports/${importId}`;
