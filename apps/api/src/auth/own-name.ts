// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own name at the active tenant (domain's name-routes.ts). It is
// kept on their person record, which the first request makes from their
// account, and a name already the same writes nothing. Changing it is theirs
// alone: no route here takes an id.

import { withTenant } from '@pixel-scientists/db';
import type { Transaction } from '@pixel-scientists/db';
import { changeOwnName, getOwnName, type OwnName } from '@pixel-scientists/domain/auth';
import { recordPersonChange } from '@pixel-scientists/party/server';

import { recordAudit } from '../audit/writer.ts';
import type { RequestContext } from '../context.ts';
import { ownPerson } from '../modules/own-person.ts';
import { openTo } from '../membership-status.ts';
import { ApiError } from '../problems.ts';
import { route, type Route } from '../routes/register.ts';
import { sessionOf, type RouteDependencies } from './routes.ts';
import type { TenantTables } from './tables.ts';

type PersonTables = {
  'party.person': {
    id: string;
    given_name: string | null;
    family_name: string | null;
    updated_by: string | null;
  };
};

export function ownNameRoutes(deps: RouteDependencies): Route[] {
  /** Runs in the caller's tenant with their membership and person. */
  const asOwn = <T>(
    context: RequestContext,
    work: (
      tx: Transaction<unknown>,
      own: { readonly membershipId: string; readonly personId: string },
    ) => Promise<T>,
  ): Promise<T> => {
    const session = sessionOf(context);
    return withTenant(deps.api, session.tenant, async (tx) => {
      const member = await tx
        .$extendTables<TenantTables>()
        .selectFrom('app.membership')
        .select('id')
        .where('user_id', '=', session.userId)
        .where(openTo(session.app))
        .executeTakeFirst();
      if (member === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
      const personId = await ownPerson(tx, {
        requestId: context.requestId,
        membership: member,
        session,
      });
      return work(tx, { membershipId: member.id, personId });
    });
  };

  const nameOf = async (tx: Transaction<unknown>, personId: string): Promise<OwnName> => {
    const person = await tx
      .$extendTables<PersonTables>()
      .selectFrom('party.person')
      .select(['given_name', 'family_name'])
      .where('id', '=', personId)
      .executeTakeFirstOrThrow();
    return { givenName: person.given_name, familyName: person.family_name };
  };

  return [
    route(getOwnName, ({ context }) => asOwn(context, (tx, { personId }) => nameOf(tx, personId))),

    route(changeOwnName, ({ context, input }) =>
      asOwn(context, async (tx, { membershipId, personId }) => {
        const { givenName, familyName } = input.body;
        const before = await nameOf(tx, personId);
        if (before.givenName === givenName && before.familyName === familyName) return before;
        await tx
          .$extendTables<PersonTables>()
          .updateTable('party.person')
          .set({ given_name: givenName, family_name: familyName, updated_by: membershipId })
          .where('id', '=', personId)
          .execute();
        await recordPersonChange(
          tx,
          personId,
          membershipId,
          { given_name: before.givenName, family_name: before.familyName },
          { given_name: givenName, family_name: familyName },
        );
        await recordAudit(
          tx,
          { kind: 'user', membershipId, requestId: context.requestId },
          {
            action: 'party.person.updated',
            entityId: personId,
            subjectPartyId: personId,
            changes: { 'party.person.given_name': {}, 'party.person.family_name': {} },
          },
        );
        return { givenName, familyName };
      }),
    ),
  ];
}
