// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Every save that changes a record is refused when it comes from a copy that
// is out of date (ADR 0089). A route that changes one without that check is
// named here with the reason it is safe, so a new one cannot be forgotten.
// A POST mostly adds something, so the ones that write over what a record
// already says are named instead.

import { expect, it } from 'vitest';

import { composeModules } from './modules.ts';

const publicTenants = {
  tenant: () => Promise.resolve(undefined),
  logo: () => Promise.resolve(undefined),
  portalCss: () => Promise.resolve(undefined),
  rounds: () => Promise.resolve([]),
  roundChecks: () => Promise.resolve([]),
  embedOrigins: () => Promise.resolve([]),
};

/** Saves that are not checked this way, and why. */
const UNCHECKED: Readonly<Record<string, string>> = {
  // Communications
  'PUT /console/mailing-service/audience':
    'an audience and its purpose are chosen once, and a second choice is refused',
  // Forms
  'PUT /portal/forms/:formId/draft':
    'names the saved copy the answers were written from, and never writes over a newer one',
  // Grants
  'PATCH /console/submissions/:submissionId/labels':
    'adds and takes off only the labels it names, and leaves every other one',
  'PUT /console/assisted-applications/:applicationId/answers':
    'names the version of the answers it changes, and is refused when they have moved on',
  'PUT /console/submissions/:submissionId/conversations/:conversationId/emails/:emailId':
    'a held email is decided once, and a second decision is refused',
  'PUT /portal/applications/:applicationId/answers':
    'names the version of the answers it changes, and is refused when they have moved on',
  'PUT /portal/applications/:applicationId/monitoring':
    'answered once, and a second set of answers is refused',
  // Organisations and people
  'PATCH /console/relationships/:relationshipId':
    'it only ends one, and one that has ended already is refused',
  // Platform
  'PUT /console/settings/portal-css':
    'names the draft it publishes, and is refused if that is no longer the newest',
  'PUT /console/teams/:teamId/members/:membershipId':
    'it only ever adds one person to a team, and does nothing if they are already in it',
  // Recruitment
  'PUT /portal/recruitment/applications/:candidateId/equality':
    'answered once, and a second answer is refused until the first is withdrawn',
};

/** Every POST that writes over what a record already says, where nothing else stops a second one. */
const CHECKED_POSTS: readonly string[] = [
  'POST /console/bid-manager/bids/:bidId/move',
  'POST /console/board-risks/:riskId/review',
  'POST /console/fundraising-asks/:askId/move',
  'POST /console/funds/:fundId/charges/:fundChargeId/end',
  'POST /console/membership/events/:eventId/attendance',
  'POST /console/membership/reviews/:reviewId/members/:memberId',
  'POST /console/recruitment/interviews/:slotId/outcome',
  'POST /console/volunteering/shifts/:shiftId/attendance',
];

it('a POST that writes over what a record says is checked in the same way', () => {
  const checked = composeModules({ publicTenants })
    .routes.filter(({ contract }) => contract.method === 'POST' && contract.refusesStale === true)
    .map(({ contract }) => `POST ${contract.path}`);
  expect(checked).toEqual(expect.arrayContaining([...CHECKED_POSTS]));
});

it('every save is checked against the copy it was made from, or says why not', () => {
  const unchecked = composeModules({ publicTenants })
    .routes.filter(
      ({ contract }) =>
        (contract.method === 'PUT' || contract.method === 'PATCH') &&
        contract.refusesStale !== true,
    )
    .map(({ contract }) => `${contract.method} ${contract.path}`);
  expect(unchecked.toSorted()).toEqual(Object.keys(UNCHECKED).toSorted());
});
