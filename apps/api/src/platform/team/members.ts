// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Changes to a team member (ADR 0010): roles, suspension, reinstatement and
// removal. Admins act on memberships only. Every change locks the team's
// memberships first, so two admins acting at once see each other's work;
// refuses the admin's own membership, bar adding to or changing their own
// roles while they keep managing the team (so one person can run a small
// funder alone), and any change that would leave the team with no active
// member who can manage it; and ends the member's sessions in this tenant
// when it takes access away, other than the admin's own. Suspending or
// removing somebody takes the console from them and leaves the portal
// (membership-status.ts). Each change writes
// its event, with role changes as values (D12).

import { isRoleOf, permissionsFor } from '@pixel-scientists/domain/platform';
import type {
  changeMemberRoles,
  reinstateMember,
  removeMember,
  suspendMember,
} from '@pixel-scientists/domain/platform/team';

import type { AuditEvent } from '../../audit/writer.ts';
import type { RevokeReason } from '../../auth/index.ts';
import type { MemberContext } from '../../context.ts';
import type { TenantTransaction } from '../../database.ts';
import { ApiError } from '../../problems.ts';
import type { Handler } from '../../routes/register.ts';
import type { LastChange } from '../../routes/stale.ts';
import type { TeamAuth } from './index.ts';
import { teamMemberships, toMember } from './read.ts';
import { checkRolesExist } from './roles.ts';
import { teamTables, type MembershipRow } from './tables.ts';

const notFound = () => new ApiError(404, undefined, { reason: 'not_found' });

const refuse = (detail: string, reason: string) => new ApiError(409, detail, { reason });

type Change = Partial<Pick<MembershipRow, 'roles' | 'status'>>;

const canManage = (row: Pick<MembershipRow, 'roles' | 'status'>): boolean =>
  row.status === 'active' &&
  permissionsFor(row.roles, 'console').includes('platform.members.manage');

/** Whether `change` takes the team's last way to manage the team from `target`. */
export function leavesNoManager(
  team: readonly MembershipRow[],
  target: MembershipRow,
  change: Change,
): boolean {
  return (
    canManage(target) &&
    !canManage({ ...target, ...change }) &&
    !team.some((other) => other.id !== target.id && canManage(other))
  );
}

/** A member, held with the rest of the team as every change to one holds them, so that two changes never wait for each other. */
export const memberChange: { lastChange: LastChange } = {
  lastChange: async (tx, { membershipId }) =>
    (await teamMemberships(tx, { lock: true })).find(({ id }) => id === membershipId)?.updated_at ??
    null,
};

interface Plan {
  readonly change: Change;
  readonly action: AuditEvent['action'];
  readonly changes: NonNullable<AuditEvent['changes']>;
  /** Set when the change takes access away, to end the member's sessions. */
  readonly revoke?: RevokeReason;
}

interface Args {
  readonly tx: TenantTransaction;
  readonly context: MemberContext;
}

/** Make the change `plan` describes to the membership, and give the membership as it now is. */
async function change(
  auth: TeamAuth,
  { tx, context }: Args,
  membershipId: string,
  plan: (target: MembershipRow) => Plan | undefined,
  { ownRoles = false }: { readonly ownRoles?: boolean } = {},
): Promise<MembershipRow> {
  const self = membershipId === context.membership.id;
  if (self && !ownRoles) {
    throw refuse('You cannot change your own membership. Ask another administrator.', 'self');
  }
  const team = await teamMemberships(tx, { lock: true });
  const target = team.find((row) => row.id === membershipId);
  if (target === undefined) throw notFound();

  const next = plan(target);
  if (next === undefined) return target;
  // Their own roles: they may add any, but must keep managing the team.
  if (self && canManage(target) && !canManage({ ...target, ...next.change })) {
    throw refuse(
      'You cannot take away your own way to manage the team. Ask another administrator.',
      'self',
    );
  }
  if (leavesNoManager(team, target, next.change)) {
    throw refuse('The team needs at least one active administrator.', 'last_manager');
  }
  const { updated_at } = await teamTables(tx)
    .updateTable('app.membership')
    .set({ ...next.change, updated_by: context.membership.id })
    .where('id', '=', target.id)
    .returning('updated_at')
    .executeTakeFirstOrThrow();
  // The admin's own session stays: the policy reads their roles at each request.
  if (next.revoke !== undefined && !self) {
    await auth.revokeSessionsForMembership(tx, {
      membershipId: target.id,
      tenant: context.session.tenant,
      requestId: context.requestId,
      reason: next.revoke,
    });
  }
  await context.audit.record({ action: next.action, entityId: target.id, changes: next.changes });
  return { ...target, ...next.change, updated_at };
}

/**
 * Why somebody's sessions end when they leave the team. What they do in the
 * portal, as an applicant or a trustee, is theirs and goes on (#1199).
 */
const leaving = (
  { roles }: Pick<MembershipRow, 'roles'>,
  reason: 'membership_suspended' | 'membership_removed',
): RevokeReason => (roles.some((role) => isRoleOf(role, 'portal')) ? 'staff_access_ended' : reason);

const statusChange = (before: MembershipRow['status'], after: MembershipRow['status']) => ({
  'app.membership.status': { before, after },
});

export const changeMemberRolesHandler =
  (auth: TeamAuth): Handler<typeof changeMemberRoles> =>
  async (args) => {
    const { roles: chosen } = args.input.body;
    await checkRolesExist(args.tx, chosen);
    const row = await change(
      auth,
      args,
      args.input.params.membershipId,
      (target) => {
        // The team page knows only console roles; what the member may do in the portal stays.
        const roles = [...chosen, ...target.roles.filter((role) => isRoleOf(role, 'portal'))];
        return roles.length === target.roles.length &&
          roles.every((role) => target.roles.includes(role))
          ? undefined
          : {
              change: { roles },
              action: 'platform.membership.roles_changed',
              changes: { 'app.membership.roles': { before: target.roles, after: roles } },
              revoke: 'roles_changed',
            };
      },
      { ownRoles: true },
    );
    return toMember(args.tx, row);
  };

export const suspendMemberHandler =
  (auth: TeamAuth): Handler<typeof suspendMember> =>
  async (args) =>
    toMember(
      args.tx,
      await change(auth, args, args.input.params.membershipId, (target) => {
        if (target.status !== 'active') throw refuse('This person is already suspended.', 'state');
        return {
          change: { status: 'suspended' },
          action: 'platform.membership.suspended',
          changes: statusChange('active', 'suspended'),
          revoke: leaving(target, 'membership_suspended'),
        };
      }),
    );

export const reinstateMemberHandler =
  (auth: TeamAuth): Handler<typeof reinstateMember> =>
  async (args) =>
    toMember(
      args.tx,
      await change(auth, args, args.input.params.membershipId, (target) => {
        if (target.status !== 'suspended') throw refuse('This person is not suspended.', 'state');
        return {
          change: { status: 'active' },
          action: 'platform.membership.reinstated',
          changes: statusChange('suspended', 'active'),
        };
      }),
    );

export const removeMemberHandler =
  (auth: TeamAuth): Handler<typeof removeMember> =>
  async (args) => {
    await change(auth, args, args.input.params.membershipId, (target) => ({
      change: { status: 'removed' },
      action: 'platform.membership.removed',
      changes: statusChange(target.status, 'removed'),
      revoke: leaving(target, 'membership_removed'),
    }));
    return undefined;
  };
