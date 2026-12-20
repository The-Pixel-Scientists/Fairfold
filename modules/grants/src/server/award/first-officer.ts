// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When an award is released, whoever owned the submission becomes the grant's
// case officer, unless someone already holds that role, so the register, Home
// and the grant page agree from day one (#241). The role starts on the
// funder's own today and is recorded as given by the member who released.

import { funderToday } from '@pixel-scientists/db';

import { CASE_OFFICER } from '../finance/register.ts';
import { grantsDb, type Tx } from '../programme/tables.ts';
import type { DecisionAudit } from '../decisions/context.ts';

/** A column the database fills in, so an insert may leave it out (kysely's `Generated`). */
type Generated<T> = {
  readonly __select__: T;
  readonly __insert__: T | undefined;
  readonly __update__: T;
};

type Tables = {
  'grants.application_owner': { application_id: string; membership_id: string };
  'grants.grant_role': {
    id: Generated<string>;
    tenant_id: string;
    application_id: string;
    role: string;
    membership_id: string;
    starts_on: string;
    ends_on: Generated<string | null>;
    created_by: string;
  };
};

/** Gives each released award's submission owner the case officer role, where none is held. */
export async function giveFirstCaseOfficers(
  tx: Tx,
  audit: DecisionAudit,
  applicationIds: readonly string[],
  actor: string,
): Promise<void> {
  if (applicationIds.length === 0) return;
  const db = grantsDb(tx).$extendTables<Tables>();
  const owners = await db
    .selectFrom('grants.application_owner as o')
    .select(['o.application_id', 'o.membership_id'])
    .where('o.application_id', 'in', applicationIds)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('grants.grant_role as r')
            .select('r.id')
            .whereRef('r.application_id', '=', 'o.application_id')
            .where('r.role', '=', CASE_OFFICER)
            .where('r.ends_on', 'is', null),
        ),
      ),
    )
    .orderBy('o.application_id')
    .execute();
  if (owners.length === 0) return;
  const startsOn = await funderToday(tx);
  await db
    .insertInto('grants.grant_role')
    .values((eb) =>
      owners.map((owner) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: owner.application_id,
        role: CASE_OFFICER,
        membership_id: owner.membership_id,
        starts_on: startsOn,
        created_by: actor,
      })),
    )
    .execute();
  for (const owner of owners) {
    await audit.record({
      action: 'grants.application.role_changed',
      entityId: owner.application_id,
      changes: {
        'grants.grant_role.role': { before: null, after: CASE_OFFICER },
        'grants.grant_role.membership_id': { before: null, after: owner.membership_id },
        'grants.grant_role.starts_on': { before: null, after: startsOn },
      },
    });
  }
}
