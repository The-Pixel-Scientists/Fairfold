// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who looks after an application or a grant: the grant's case officer today
// where one is named on it (#241), else whoever owns the submission. The
// register, Home and the messages waiting all go by this.

import type { Tx } from '../programme/tables.ts';

/** The grant role whose holder is the grant's officer on the register (#241). */
export const CASE_OFFICER = 'case_officer';

type Tables = {
  'grants.application_owner': { application_id: string; membership_id: string };
  'grants.grant_role': {
    application_id: string;
    role: string;
    membership_id: string;
    starts_on: string;
    ends_on: string | null;
  };
};

/** The membership that looks after each application on `onDay`, by application id. */
export async function officersOf(
  tx: Tx,
  applicationIds: readonly string[],
  onDay: string,
): Promise<ReadonlyMap<string, string>> {
  if (applicationIds.length === 0) return new Map();
  const db = tx.$extendTables<Tables>();
  const [owners, officers] = await Promise.all([
    db
      .selectFrom('grants.application_owner')
      .select(['application_id', 'membership_id'])
      .where('application_id', 'in', applicationIds)
      .execute(),
    db
      .selectFrom('grants.grant_role')
      .select(['application_id', 'membership_id'])
      .where('application_id', 'in', applicationIds)
      .where('role', '=', CASE_OFFICER)
      // ISO dates compare as text in the same order as dates.
      .where((eb) => eb(eb.cast<string>('starts_on', 'text'), '<=', onDay))
      .where((eb) =>
        eb.or([eb('ends_on', 'is', null), eb(eb.cast<string>('ends_on', 'text'), '>=', onDay)]),
      )
      .execute(),
  ]);
  return new Map(
    [...owners, ...officers].map((row): [string, string] => [
      row.application_id,
      row.membership_id,
    ]),
  );
}
