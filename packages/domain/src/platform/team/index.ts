// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Team and invitation contracts: the `/platform/team` subpath of the domain
// package. Accepting an invitation is an auth route (`/auth`). Teams, the
// groups that restricted records name, and emergency access to those
// records are here too (ADR 0037).

import '../../jitless/index.ts';

export {
  breakGlassGrantSchema,
  breakGlassOpenSchema,
  breakGlassOutcomes,
  breakGlassQueueItemSchema,
  breakGlassReasons,
  breakGlassReasonTextSchema,
  breakGlassReviewItemSchema,
  breakGlassReviewSchema,
  breakGlassRoutes,
  handOnRecord,
  listBreakGlassQueue,
  listOwnBreakGlass,
  listUnreachedRecords,
  openBreakGlass,
  readBreakGlassReview,
  reviewBreakGlass,
  unreachedRecordSchema,
  type BreakGlassGrant,
  type BreakGlassQueueItem,
  type BreakGlassOutcome,
  type BreakGlassReason,
  type UnreachedRecord,
} from './break-glass.ts';
export {
  changeMemberRoles,
  getTeam,
  inviteMember,
  reinstateMember,
  removeMember,
  revokeInvitation,
  suspendMember,
  teamRoutes,
} from './routes.ts';
export {
  changeShippedRole,
  createTeamRole,
  listTeamRoles,
  ownRoleSchema,
  removeTeamRole,
  roleDescriptionSchema,
  roleNameSchema,
  sameRoleName,
  rolePermissionsSchema,
  shippedRoleChangeSchema,
  teamRoleRoutes,
  teamRoleSchema,
  teamRolesAnswerSchema,
  updateTeamRole,
  type ShippedRoleChange,
  type TeamRole,
  type TeamRolesAnswer,
} from './roles.ts';
export {
  consoleRoleSchema,
  invitationSchema,
  MAX_MEMBER_ROLES,
  shippedConsoleRoleSchema,
  inviteSchema,
  memberSchema,
  memberStatuses,
  rolesChangeSchema,
  teamRolesSchema,
  teamSchema,
  type Invitation,
  type Member,
  type Team,
} from './schemas.ts';
export {
  addTeamMember,
  archiveTeam,
  createTeam,
  listTeams,
  readTeam,
  removeTeamMember,
  renameTeam,
  restoreTeam,
  teamDetailSchema,
  teamListSchema,
  teamMemberSchema,
  teamNameBodySchema,
  teamNameSchema,
  teamsRoutes,
  teamSummarySchema,
  type TeamDetail,
  type TeamSummary,
} from './teams.ts';
