// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How the worker reaches a member by email, and links them to a console
// page. A member's own person record holds their address and given name,
// never their sign-in address; an erased person's placeholder address is
// never written to. The console's pages live under the funder's slug, so a
// link carries it (#360).

import { contactDetails, personIdForUser } from '@pixel-scientists/party/server';
import type { Permission } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../database.ts';
import { membersWith } from '../members.ts';

type Tables = {
  'app.membership': { id: string; user_id: string; status: string };
  'app.tenant': { id: string; slug: string };
};

const ERASED_ADDRESS = /@erased\.invalid$/;

/**
 * An active member's own address and given name while they still hold
 * `permission`: a member whose role no longer allows it is sent nothing,
 * not even the name of what they could once read.
 */
export async function memberContact(
  tx: TenantTransaction,
  membershipId: string,
  permission: Permission,
): Promise<{ readonly email: string; readonly givenName: string | null } | null> {
  const member = await tx
    .$extendTables<Tables>()
    .selectFrom('app.membership')
    .select(['user_id', 'status'])
    .where('id', '=', membershipId)
    .executeTakeFirst();
  if (member?.status !== 'active') return null;
  if (!(await membersWith(tx, permission)).includes(membershipId)) return null;
  const personId = await personIdForUser(tx, member.user_id);
  const contact = personId === null ? null : await contactDetails(tx, personId);
  return contact === null || ERASED_ADDRESS.test(contact.email) ? null : contact;
}

/**
 * A console page's address for an email, as the console routes it:
 * `<console address>/<funder's slug><path>`. Null where the console's
 * address is not set, so the email says how to find the page instead.
 */
export async function consoleLink(
  tx: TenantTransaction,
  consoleAddress: string | null,
  path: `/${string}`,
): Promise<string | null> {
  if (consoleAddress === null) return null;
  const { slug } = await tx
    .$extendTables<Tables>()
    .selectFrom('app.tenant')
    .select('slug')
    .executeTakeFirstOrThrow();
  return `${consoleAddress}/${slug}${path}`;
}
