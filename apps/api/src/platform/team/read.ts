// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Reading the team: its members, with the names and addresses the party
// module holds, and its pending invitations. Only fields the team page
// shows leave here; an account's password, MFA and sessions are not reachable.

import {
  consoleRoleSchema,
  shippedConsoleRoleSchema,
  type Invitation,
  type Member,
} from '@pixel-scientists/domain/platform/team';
import { contactDetails, peopleByUserIds } from '@pixel-scientists/party/server';
import type { ExpressionBuilder } from '@pixel-scientists/db';

import { mayInvite } from '../../auth/index.ts';
import type { TenantTransaction } from '../../database.ts';
import { teamTables, type MembershipRow } from './tables.ts';

/**
 * Whether a membership holds a console role: a shipped one, or one of the
 * funder's own, whose keys start custom_ (issue 90).
 */
export const holdsConsoleRole = (
  eb: ExpressionBuilder<{ 'app.membership': { roles: string[] } }, 'app.membership'>,
) =>
  eb.or([
    eb('roles', '&&', eb.val([...shippedConsoleRoleSchema.options])),
    eb(
      eb.fn<string>('pg_catalog.array_to_string', [eb.ref('roles'), eb.val(',')]),
      '~',
      '(^|,)custom_',
    ),
  ]);

const isConsoleRole = (role: string): role is Member['roles'][number] =>
  consoleRoleSchema.safeParse(role).success;

/**
 * The team's memberships that have not been removed, in id order: those that
 * hold a console role, so an applicant is never on it. Lock them to make
 * changes run one at a time.
 */
export function teamMemberships(tx: TenantTransaction, options: { lock: boolean }) {
  const query = teamTables(tx)
    .selectFrom('app.membership')
    .select(['id', 'user_id', 'roles', 'status', 'updated_at'])
    .where('status', '<>', 'removed')
    .where(holdsConsoleRole)
    .orderBy('id');
  return options.lock ? query.forNoKeyUpdate().execute() : query.execute();
}

type People = Awaited<ReturnType<typeof peopleByUserIds>>;

async function describe(
  tx: TenantTransaction,
  row: MembershipRow,
  people: People,
): Promise<Member> {
  const person = people.get(row.user_id);
  const contact = person && (await contactDetails(tx, person.personId));
  const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
  return {
    id: row.id,
    name: name === '' ? null : name,
    // A member whose person record is missing shows no address.
    email: contact?.email ?? '',
    roles: row.roles.filter(isConsoleRole),
    status: row.status === 'suspended' ? 'suspended' : 'active',
    updatedAt: row.updated_at.toISOString(),
  };
}

/** The members to show for these memberships, with their name and address from party. */
export async function toMembers(
  tx: TenantTransaction,
  rows: readonly MembershipRow[],
): Promise<Member[]> {
  const people = await peopleByUserIds(
    tx,
    rows.map((row) => row.user_id),
  );
  return Promise.all(rows.map((row) => describe(tx, row, people)));
}

/** The member to show for one membership. */
export async function toMember(tx: TenantTransaction, row: MembershipRow): Promise<Member> {
  return describe(tx, row, await peopleByUserIds(tx, [row.user_id]));
}

/**
 * The pending invitations, oldest first. One that ran out is marked as
 * expired, so the team sees that the person never joined (#1203), and one
 * whose sender may no longer invite as ended: accepting either is refused.
 */
export async function pendingInvitations(tx: TenantTransaction): Promise<Invitation[]> {
  const rows = await teamTables(tx)
    .selectFrom('app.invitation as i')
    .leftJoin('app.membership as m', 'm.id', 'i.created_by')
    .select(['i.id', 'i.email', 'i.roles', 'i.expires_at', 'i.created_by'])
    .select(['m.roles as sender_roles', 'm.status as sender_status'])
    .select((eb) => eb('i.expires_at', '<=', eb.fn<Date>('now')).as('expired'))
    .where('i.status', '=', 'pending')
    .orderBy('i.created_at')
    .orderBy('i.id')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    roles: row.roles.filter(isConsoleRole),
    expiresAt: row.expires_at.toISOString(),
    invitedBy: row.created_by,
    ...(row.created_by === null ||
    mayInvite({ roles: row.sender_roles ?? [], status: row.sender_status ?? 'removed' })
      ? {}
      : { ended: true }),
    ...(row.expired ? { expired: true } : {}),
  }));
}

/** The names and descriptions of the funder's own roles, for the team page (issue 90). */
export async function ownRoleNames(
  tx: TenantTransaction,
): Promise<{ key: string; name: string; description: string }[]> {
  const rows = await tx
    .$extendTables<{
      'app.tenant_role': {
        key: string;
        name: string | null;
        description: string;
        created_at: Date;
      };
    }>()
    .selectFrom('app.tenant_role')
    .select(['key', 'name', 'description'])
    .where('name', 'is not', null)
    .orderBy('created_at')
    .execute();
  return rows.flatMap(({ key, name, description }) =>
    name === null ? [] : [{ key, name, description }],
  );
}
