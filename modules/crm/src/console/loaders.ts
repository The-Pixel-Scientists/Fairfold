// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What each page reads from the API. A record the member may not see reads
// the same as one that is not there, so the page cannot say which it is.

import { call, ProblemError } from '@pixel-scientists/domain/api';
import type { CustomValues } from '@pixel-scientists/domain/platform';
import {
  getOrganisationFields,
  getOrganisationHistory,
  getPersonFields,
  getPersonHistory,
  listChangeRequests,
  updateOrganisationFields,
  updatePersonFields,
} from '@pixel-scientists/party/contracts';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  getCrmOverview,
  getOrganisationRecord,
  getPersonRecord,
  getTimeline,
  searchParties,
} from '../contracts/index.ts';
import type { PartySearchRequest } from '../contracts/index.ts';

export const NOT_FOUND = { state: 'not_found' } as const;

/** What CRM opens on, with how many organisation changes wait when the member may see them. */
export async function loadOverview(changes: boolean) {
  const [overview, pending] = await Promise.all([
    call(getCrmOverview, {}),
    changes ? call(listChangeRequests, { query: { state: 'pending' } }) : null,
  ]);
  return { overview, pending: pending?.pending ?? null };
}

async function orNotFound<T>(read: () => Promise<T>): Promise<T | typeof NOT_FOUND> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof ProblemError && (error.status === 403 || error.status === 404)) {
      return NOT_FOUND;
    }
    throw error;
  }
}

export const loadOrganisation = (organisationId: string) =>
  orNotFound(() => call(getOrganisationRecord, { params: { organisationId } }));

/** The funder's own fields on an organisation, and their values. */
export const loadOrganisationFields = (organisationId: string) =>
  call(getOrganisationFields, { params: { organisationId } });

export const saveOrganisationFields = (
  organisationId: string,
  values: CustomValues,
  options: OpenedAt,
) => call(updateOrganisationFields, { params: { organisationId }, body: { values } }, options);

export const loadPersonFields = (personId: string) =>
  call(getPersonFields, { params: { personId } });

export const savePersonFields = (personId: string, values: CustomValues, options: OpenedAt) =>
  call(updatePersonFields, { params: { personId }, body: { values } }, options);

export const loadPerson = (personId: string) =>
  orNotFound(() => call(getPersonRecord, { params: { personId } }));

/** The term travels in the body, never in an address. */
export const search = (body: PartySearchRequest) => call(searchParties, { body });

export const loadTimeline = (partyId: string, cursor?: string) =>
  call(getTimeline, { params: { partyId }, query: cursor === undefined ? {} : { cursor } });

export const loadOrganisationHistory = (organisationId: string, cursor?: string) =>
  call(getOrganisationHistory, {
    params: { organisationId },
    query: cursor === undefined ? {} : { cursor },
  });

export const loadPersonHistory = (personId: string, cursor?: string) =>
  call(getPersonHistory, { params: { personId }, query: cursor === undefined ? {} : { cursor } });
