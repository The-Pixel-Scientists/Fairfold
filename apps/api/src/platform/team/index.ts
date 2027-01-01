// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The team routes for tenant admins (S02-14), matched with their contracts:
// the members and pending invitations, and each change to them. The policy
// has already checked `platform.members.manage` and step-up before a handler
// runs.

import {
  changeMemberRoles,
  changeShippedRole,
  createTeamRole,
  getTeam,
  listTeamRoles,
  removeTeamRole,
  updateTeamRole,
  inviteMember,
  reinstateMember,
  removeMember,
  revokeInvitation,
  suspendMember,
} from '@pixel-scientists/domain/platform/team';

import type { Auth } from '../../auth/index.ts';
import { ApiError } from '../../problems.ts';
import { route, type Handler, type Route } from '../../routes/register.ts';
import { changeOf } from '../../routes/stale.ts';
import { inviteMemberHandler, revokeInvitationHandler } from './invitations.ts';
import {
  changeMemberRolesHandler,
  memberChange,
  reinstateMemberHandler,
  removeMemberHandler,
  suspendMemberHandler,
} from './members.ts';
import { ownRoleNames, pendingInvitations, teamMemberships, toMembers } from './read.ts';
import {
  changeShippedRoleHandler,
  createTeamRoleHandler,
  listTeamRolesHandler,
  ownRoleById,
  removeTeamRoleHandler,
  shippedRoleChange,
  updateTeamRoleHandler,
} from './roles.ts';

/** What the team routes need of the auth module. */
export type TeamAuth = Pick<Auth, 'createInvitation' | 'revokeSessionsForMembership'>;

const getTeamHandler: Handler<typeof getTeam> = async ({ tx }) => ({
  members: await toMembers(tx, await teamMemberships(tx, { lock: false })),
  invitations: await pendingInvitations(tx),
  ownRoles: await ownRoleNames(tx),
});

export function teamRoutes(auth: TeamAuth): readonly Route[] {
  return [
    route(getTeam, getTeamHandler),
    route(inviteMember, inviteMemberHandler(auth), {
      replay: async ({ tx, id }) =>
        (await pendingInvitations(tx)).find((invitation) => invitation.id === id) ??
        Promise.reject(new ApiError(404, undefined, { reason: 'not_found' })),
    }),
    route(revokeInvitation, revokeInvitationHandler),
    route(changeMemberRoles, changeMemberRolesHandler(auth), memberChange),
    route(suspendMember, suspendMemberHandler(auth)),
    route(reinstateMember, reinstateMemberHandler(auth)),
    route(removeMember, removeMemberHandler(auth)),
    route(listTeamRoles, listTeamRolesHandler),
    route(createTeamRole, createTeamRoleHandler, {
      replay: ({ tx, id }) => ownRoleById(tx, id),
    }),
    route(updateTeamRole, updateTeamRoleHandler, changeOf('app.tenant_role', 'roleId')),
    route(changeShippedRole, changeShippedRoleHandler, shippedRoleChange),
    route(removeTeamRole, removeTeamRoleHandler),
  ];
}
