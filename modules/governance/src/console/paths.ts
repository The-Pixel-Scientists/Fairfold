// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The addresses of the governance pages, inside the organisation's address.

export const GOVERNANCE_PATH = '/governance';
export const DELEGATIONS_PATH = '/governance/delegations';
export const INTERESTS_PATH = '/governance/interests';
export const REGISTER_PATH = '/governance/decisions';

export const boardPath = (boardId: string) => `/governance/${boardId}`;
export const meetingPath = (meetingId: string) => `/governance/meetings/${meetingId}`;

export const proposalPath = (proposalId: string) => `/governance/proposals/${proposalId}`;

export const RISKS_PATH = '/governance/risks';
export const POLICIES_PATH = '/governance/policies';
export const LIBRARY_PATH = '/governance/library';
export const INCIDENTS_PATH = '/governance/incidents';
export const OWN_INTERESTS_PATH = '/governance/my-interests';
export const TRUSTEES_PATH = '/governance/trustees';
export const REGISTER_SETTINGS_PATH = '/governance/settings';

export const riskPath = (riskId: string) => `${RISKS_PATH}/${riskId}`;
export const policyPath = (policyId: string) => `${POLICIES_PATH}/${policyId}`;
export const draftPath = (policyId: string) => `${POLICIES_PATH}/${policyId}/draft`;
export const libraryPath = (policyId: string) => `${LIBRARY_PATH}/${policyId}`;
export const incidentPath = (incidentId: string) => `${INCIDENTS_PATH}/${incidentId}`;

/** A list's address for these filters, leaving out what is not set. */
export function addressOf(
  path: string,
  query: Readonly<Record<string, string | undefined>>,
): string {
  const entries = Object.entries(query).flatMap(([key, value]) =>
    value === undefined || value === '' ? [] : [[key, value]],
  );
  return entries.length === 0 ? path : `${path}?${new URLSearchParams(entries).toString()}`;
}
