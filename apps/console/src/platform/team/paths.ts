// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The team screens' addresses, inside the funder's address. The invitation
// page's link carries its token after `#token=`, which no server sees.

export const TEAM_PATH = '/team';
export const ROLES_PATH = '/team/roles';
export const INVITATION_PATH = '/invitation';

export const TEAMS_PATH = '/teams';
export const EMERGENCY_ACCESS_PATH = '/emergency-access';
export const emergencyReviewPath = (grantId: string) => `${EMERGENCY_ACCESS_PATH}/${grantId}`;
