// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The names of a tenant's members, by membership id, as their person
// records hold them now: for a screen that says who asked, who decided or
// who a task is given to. A member with no name on record maps to null, and
// a screen words that itself (#286).

import { peopleByUserIds } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../../database.ts';

type MembershipTables = {
  'app.membership': { id: string; user_id: string };
};

/** Each membership id's name, or null where the person has none on record. Unknown ids are left out. */
export async function memberNames(
  tx: TenantTransaction,
  membershipIds: readonly string[],
): Promise<ReadonlyMap<string, string | null>> {
  const ids = [...new Set(membershipIds)];
  if (ids.length === 0) return new Map();
  const members = await tx
    .$extendTables<MembershipTables>()
    .selectFrom('app.membership')
    .select(['id', 'user_id'])
    .where('id', 'in', ids)
    .execute();
  const people = await peopleByUserIds(
    tx,
    members.map((member) => member.user_id),
  );
  return new Map(
    members.map((member) => {
      const person = people.get(member.user_id);
      const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
      return [member.id, name === '' ? null : name];
    }),
  );
}
