// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who sees the referrals a service's form brings in. They wait outside any
// case, so no case can say who may read them: they go to the people who
// would be on the case the moment it was made (ADR 0081).

import type { CaseContext, Team } from './context.ts';

interface TakesReferrals {
  readonly opens_to: string;
  readonly intake_team_id: string | null;
}

/** Whether the member may read, and take in, what comes to this service's form. */
export function takesIn(
  { membership }: CaseContext,
  service: TakesReferrals,
  teams: readonly Team[],
): boolean {
  if (!membership.permissions.has('cases.cases.write')) return false;
  if (service.opens_to === 'everyone') return true;
  return teams.some(
    ({ id, inUse, members }) =>
      inUse && id === service.intake_team_id && members.includes(membership.id),
  );
}
