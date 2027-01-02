// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an administrator can do to the team: each change, the call that makes
// it, the words that confirm it, and its effect on the list on screen.

import { ProblemError } from '@pixel-scientists/domain/api';
import { permissionsFor, roles } from '@pixel-scientists/domain/platform';
import type { Role } from '@pixel-scientists/domain/platform';
import {
  changeMemberRoles,
  inviteMember,
  reinstateMember,
  removeMember,
  revokeInvitation,
  suspendMember,
} from '@pixel-scientists/domain/platform/team';
import type { Invitation, Member, Team } from '@pixel-scientists/domain/platform/team';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import { callApi } from '../../api.ts';

export type Change =
  | { kind: 'invite'; email: string; roles: readonly Role[] }
  | { kind: 'roles'; member: Member; roles: readonly Role[]; opened: OpenedAt }
  | { kind: 'suspend' | 'reinstate' | 'remove'; member: Member }
  | { kind: 'revoke'; invitation: Invitation };

/** What the API says when an action needs a recent sign-in. It has no code of its own to match. */
export const STEP_UP_NEEDED = 'Confirm it is you again, then try again.';

export const needsStepUp = (error: unknown): boolean =>
  error instanceof ProblemError && error.status === 403 && error.detail === STEP_UP_NEEDED;

/** The shipped name of a role, for where the funder's own words are not to hand. */
const shippedLabel = (role: string): string =>
  Object.hasOwn(roles, role) ? roles[role as Role].label : role;

/** The person's name, or their address until they have one. */
export const displayName = (member: Pick<Member, 'name' | 'email'>): string =>
  member.name ?? member.email;

export interface Outcome {
  /** Says what was done, naming who it was done to. */
  message: string;
  /** The list as it is after the change. */
  team: (current: Team) => Team;
}

/** The roles let whoever holds them invite people, and keep the invitations they sent working. */
export const letsInvite = (held: readonly string[]): boolean =>
  permissionsFor(held, 'console').includes('platform.members.manage');

/** The invitations still waiting that a member sent. They end when the member can no longer invite. */
export const sentBy = (invitations: readonly Invitation[], member: Member): Invitation[] =>
  invitations.filter((invitation) => invitation.invitedBy === member.id && works(invitation));

/** Whether an invitation can still be accepted: it has not run out, nor ended with its sender's part in the team. */
export const works = ({ ended, expired }: Invitation): boolean =>
  ended !== true && expired !== true;

/** The invitations after their sender changed: ended once `mayInvite` is false, and back when it is true. */
const afterSender = (current: Team, id: string, mayInvite: boolean): Invitation[] =>
  current.invitations.map((invitation) => {
    if (invitation.invitedBy !== id) return invitation;
    if (!mayInvite) return { ...invitation, ended: true };
    const working = { ...invitation };
    delete working.ended;
    return working;
  });

const replaceMember = (updated: Member) => (current: Team) => ({
  ...current,
  members: current.members.map((member) => (member.id === updated.id ? updated : member)),
  invitations: afterSender(
    current,
    updated.id,
    updated.status === 'active' && letsInvite(updated.roles),
  ),
});

/**
 * Makes the change. Throws the API's problem when it is refused. `roleLabel`
 * gives the funder's name for a role, for the words that confirm it.
 */
export async function perform(
  change: Change,
  roleLabel: (role: string) => string = shippedLabel,
): Promise<Outcome> {
  switch (change.kind) {
    case 'invite': {
      const invitation = await callApi(inviteMember, {
        body: { email: change.email, roles: [...change.roles] },
      });
      return {
        message: `Invitation sent to ${invitation.email}. It works for 7 days.`,
        // A new invitation to an address replaces its earlier one.
        team: (current) => ({
          ...current,
          invitations: [
            ...current.invitations.filter(
              (earlier) => earlier.email.toLowerCase() !== invitation.email.toLowerCase(),
            ),
            invitation,
          ],
        }),
      };
    }
    case 'roles': {
      const updated = await callApi(
        changeMemberRoles,
        {
          params: { membershipId: change.member.id },
          body: { roles: [...change.roles] },
        },
        change.opened,
      );
      return {
        message: `Roles changed for ${displayName(updated)}: ${updated.roles.map(roleLabel).join(', ')}.`,
        team: replaceMember(updated),
      };
    }
    case 'suspend': {
      const updated = await callApi(suspendMember, { params: { membershipId: change.member.id } });
      return {
        message: `${displayName(updated)} is suspended and signed out.`,
        team: replaceMember(updated),
      };
    }
    case 'reinstate': {
      const updated = await callApi(reinstateMember, {
        params: { membershipId: change.member.id },
      });
      return {
        message: `${displayName(updated)} can sign in again.`,
        team: replaceMember(updated),
      };
    }
    case 'remove':
      await callApi(removeMember, { params: { membershipId: change.member.id } });
      return {
        message: `${displayName(change.member)} is removed from the team and signed out.`,
        team: (current) => ({
          ...current,
          members: current.members.filter((member) => member.id !== change.member.id),
          invitations: afterSender(current, change.member.id, false),
        }),
      };
    case 'revoke':
      await callApi(revokeInvitation, { params: { invitationId: change.invitation.id } });
      return {
        message: `The invitation to ${change.invitation.email} is revoked.`,
        team: (current) => ({
          ...current,
          invitations: current.invitations.filter(({ id }) => id !== change.invitation.id),
        }),
      };
  }
}
