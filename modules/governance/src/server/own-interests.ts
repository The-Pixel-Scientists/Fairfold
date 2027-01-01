// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a person declares about themselves, and their saying from time to
// time that it is right (#394, ADR 0069): the same rules for staff in the
// console and trustees in the portal, who differ only in how the person is
// found. Whoever keeps the register sees each entry there, and links it to
// an organisation so that votes and reviews are checked against it.
//
// It also answers whether reviewers have declared an interest in an
// applicant, for Grants to ask when it gives out reviews.

import { governanceRefusals } from '../contracts/index.ts';
import type { OwnInterestInput, OwnInterests } from '../contracts/index.ts';
import {
  governanceDb,
  todayFor,
  type Args,
  type GovernanceContext,
  type GovernanceDependencies,
  type PersonalContext,
  type Tx,
} from './context.ts';
import { readSettings } from './settings.ts';
import { confirmAgainOn, confirmations, trusteeOf } from './trustees.ts';

export interface InterestParams {
  readonly params: { readonly interestId: string };
}

/** The person's own entries, latest first, those that still hold before those that ended. */
async function readOwn(
  deps: GovernanceDependencies,
  tx: Tx,
  personId: string,
): Promise<OwnInterests> {
  const [today, settings, rows, confirmed] = await Promise.all([
    todayFor(deps, tx),
    readSettings(tx),
    governanceDb(tx)
      .selectFrom('governance.declared_interest')
      .select((eb) => [
        'id',
        'nature',
        'summary',
        eb.cast<string>('declared_on', 'text').as('declared_on'),
        eb.cast<string | null>('ended_on', 'text').as('ended_on'),
        'organisation_id',
      ])
      .where('person_id', '=', personId)
      .orderBy((eb) => eb('ended_on', 'is not', null))
      .orderBy('declared_on', 'desc')
      .orderBy('id')
      .execute(),
    confirmations(tx, [personId]),
  ]);
  const organisations = await deps.organisations(
    tx,
    rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id])),
  );
  const confirmedOn = confirmed.get(personId) ?? null;
  return {
    today,
    interests: rows.map((row) => ({
      id: row.id,
      nature: row.nature,
      summary: row.summary,
      declaredOn: row.declared_on,
      endedOn: row.ended_on,
      organisationName:
        row.organisation_id === null ? null : (organisations.get(row.organisation_id) ?? null),
    })),
    confirmedOn,
    dueOn: confirmAgainOn(confirmedOn, settings.interestsMonths),
  };
}

export function ownInterestHandlers(deps: GovernanceDependencies) {
  async function declare(
    tx: Tx,
    context: GovernanceContext,
    personId: string,
    input: OwnInterestInput,
  ): Promise<OwnInterests> {
    const today = await todayFor(deps, tx);
    const { id } = await governanceDb(tx)
      .insertInto('governance.declared_interest')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        person_id: personId,
        nature: input.nature,
        summary: input.summary,
        declared_on: today,
        ended_on: null,
        organisation_id: null,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.declared_interest.recorded',
      entityId: id,
      changes: {
        'governance.declared_interest.nature': {},
        'governance.declared_interest.summary': {},
        'governance.declared_interest.declared_on': { after: today },
      },
    });
    return readOwn(deps, tx, personId);
  }

  async function end(
    tx: Tx,
    context: GovernanceContext,
    personId: string,
    interestId: string,
  ): Promise<OwnInterests> {
    const today = await todayFor(deps, tx);
    const found = await governanceDb(tx)
      .selectFrom('governance.declared_interest')
      .select((eb) => ['id', eb.cast<string | null>('ended_on', 'text').as('ended_on')])
      .where('id', '=', interestId)
      .where('person_id', '=', personId)
      .forUpdate()
      .executeTakeFirst();
    if (found === undefined) throw deps.notFound();
    if (found.ended_on !== null) throw deps.refuse(409, governanceRefusals.interestEnded);
    await governanceDb(tx)
      .updateTable('governance.declared_interest')
      .set({ ended_on: today, updated_by: context.membership.id })
      .where('id', '=', interestId)
      .execute();
    await context.audit.record({
      action: 'governance.declared_interest.changed',
      entityId: interestId,
      changes: { 'governance.declared_interest.ended_on': { before: null, after: today } },
    });
    return readOwn(deps, tx, personId);
  }

  /** Saying it twice on one day says it once. */
  async function confirm(
    tx: Tx,
    context: GovernanceContext,
    personId: string,
  ): Promise<OwnInterests> {
    const today = await todayFor(deps, tx);
    if ((await confirmations(tx, [personId])).get(personId) !== today) {
      const { id } = await governanceDb(tx)
        .insertInto('governance.interest_confirmation')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          person_id: personId,
          confirmed_on: today,
          confirmed_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({
        action: 'governance.interest_confirmation.recorded',
        entityId: id,
        changes: { 'governance.interest_confirmation.confirmed_on': { after: today } },
      });
    }
    return readOwn(deps, tx, personId);
  }

  type Own<I> = Args<I> & { readonly context: PersonalContext };
  const self = ({ tx, context }: Own<unknown>) => deps.trustees.ownPerson(tx, context);
  const trustee = async ({ tx, context }: Args<unknown>) =>
    (await trusteeOf(deps, tx, context.membership.id)).personId;

  return {
    getOwnInterests: async (args: Own<unknown>) => readOwn(deps, args.tx, await self(args)),
    declareOwnInterest: async (args: Own<{ body: OwnInterestInput }>) =>
      declare(args.tx, args.context, await self(args), args.input.body),
    endOwnInterest: async (args: Own<InterestParams>) =>
      end(args.tx, args.context, await self(args), args.input.params.interestId),
    confirmOwnInterests: async (args: Own<unknown>) =>
      confirm(args.tx, args.context, await self(args)),
    getTrusteeInterests: async (args: Args<unknown>) => readOwn(deps, args.tx, await trustee(args)),
    declareTrusteeInterest: async (args: Args<{ body: OwnInterestInput }>) =>
      declare(args.tx, args.context, await trustee(args), args.input.body),
    endTrusteeInterest: async (args: Args<InterestParams>) =>
      end(args.tx, args.context, await trustee(args), args.input.params.interestId),
    confirmTrusteeInterests: async (args: Args<unknown>) =>
      confirm(args.tx, args.context, await trustee(args)),
  };
}

/** Whether a reviewer with a declared interest may still be chosen, and the interests found. */
export interface ReviewConflicts {
  readonly rule: 'warn' | 'stop';
  /** Each member who has declared an interest, with each organisation it is in. */
  readonly interests: readonly {
    readonly membershipId: string;
    readonly organisationId: string;
  }[];
}

/**
 * Which of these members have an interest, holding today or ending today, in one of these
 * organisations. `personOf` names each member's own person; a trustee's
 * access may name another record of the same person, so both are checked.
 */
export async function reviewConflicts(
  tx: Tx,
  input: {
    readonly personOf: ReadonlyMap<string, string>;
    readonly membershipIds: readonly string[];
    readonly organisationIds: readonly string[];
    readonly today: string;
  },
): Promise<ReviewConflicts> {
  const { reviewConflictRule: rule } = await readSettings(tx);
  if (input.membershipIds.length === 0 || input.organisationIds.length === 0) {
    return { rule, interests: [] };
  }
  const access = await governanceDb(tx)
    .selectFrom('governance.trustee_access')
    .select(['membership_id', 'person_id'])
    .where('membership_id', 'in', [...input.membershipIds])
    .execute();
  const pairs = [
    ...[...input.personOf].filter(([id]) => input.membershipIds.includes(id)),
    ...access.flatMap((row) =>
      row.membership_id === null ? [] : [[row.membership_id, row.person_id] as const],
    ),
  ];
  if (pairs.length === 0) return { rule, interests: [] };
  const declared = await governanceDb(tx)
    .selectFrom('governance.declared_interest')
    .select(['person_id', 'organisation_id'])
    .where('person_id', 'in', [...new Set(pairs.map(([, personId]) => personId))])
    .where('organisation_id', 'in', [...new Set(input.organisationIds)])
    .where('declared_on', '<=', input.today)
    .where((eb) => eb.or([eb('ended_on', 'is', null), eb('ended_on', '>=', input.today)]))
    .execute();
  return {
    rule,
    interests: pairs.flatMap(([membershipId, personId]) =>
      declared.flatMap((row) =>
        row.person_id === personId && row.organisation_id !== null
          ? [{ membershipId, organisationId: row.organisation_id }]
          : [],
      ),
    ),
  };
}
