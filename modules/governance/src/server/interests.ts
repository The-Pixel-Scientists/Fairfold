// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The register of interests' handlers. An interest is about one person
// from the shared record. Reading the register writes a read event for
// each entry, with its person as the subject, as other sensitive reads do.
// Audit events name the dates and that the wording changed, never the
// nature or the wording itself. An erased person's entry reads 'erased'
// and changes no more.

import {
  governanceMessages,
  governanceRefusals,
  type Interest,
  type InterestInput,
  type InterestList,
  type InterestUpdate,
} from '../contracts/index.ts';
import {
  changesBetween,
  fieldProblem,
  governanceDb,
  iso,
  todayFor,
  type Args,
  type GovernanceDb,
  type GovernanceDependencies,
  type Personal,
  type PersonalContext,
  type PersonLabel,
  type Tx,
} from './context.ts';

export interface InterestParams {
  readonly params: { readonly interestId: string };
}

/** Interests with their dates as text, so no time zone touches them. */
const selectInterests = (db: GovernanceDb) =>
  db
    .selectFrom('governance.declared_interest')
    .select((eb) => [
      'id',
      'person_id',
      'nature',
      'summary',
      eb.cast<string>('declared_on', 'text').as('declared_on'),
      eb.cast<string | null>('ended_on', 'text').as('ended_on'),
      'organisation_id',
      'created_at',
      'updated_at',
    ]);

type InterestRow = Awaited<
  ReturnType<ReturnType<typeof selectInterests>['executeTakeFirstOrThrow']>
>;

const toInterest = (
  row: InterestRow,
  people: ReadonlyMap<string, PersonLabel>,
  organisations: ReadonlyMap<string, string>,
): Interest => ({
  id: row.id,
  personId: row.person_id,
  personName: people.get(row.person_id)?.name ?? null,
  nature: row.nature,
  summary: row.summary,
  declaredOn: row.declared_on,
  endedOn: row.ended_on,
  organisationId: row.organisation_id,
  organisationName:
    row.organisation_id === null ? null : (organisations.get(row.organisation_id) ?? null),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});

const written = ({ nature, summary, declaredOn, endedOn, organisationId }: InterestUpdate) => ({
  nature,
  summary,
  declared_on: declaredOn,
  ended_on: endedOn,
  organisation_id: organisationId,
});

/** The organisations the rows name. */
const organisationIdsOf = (rows: readonly InterestRow[]) =>
  rows.flatMap((row) => (row.organisation_id === null ? [] : [row.organisation_id]));

/** Named in an event, without their values: both are about the person. */
const UNKEPT = ['nature', 'summary'] as const;

export function interestHandlers(deps: GovernanceDependencies) {
  const field = fieldProblem(deps);

  async function readInterest(tx: Tx, interestId: string, lock = false): Promise<InterestRow> {
    const query = selectInterests(governanceDb(tx)).where('id', '=', interestId);
    const row = await (lock ? query.forUpdate() : query).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  const named = async (tx: Tx, row: InterestRow): Promise<Interest> =>
    toInterest(
      row,
      await deps.people(tx, [row.person_id]),
      await deps.organisations(tx, organisationIdsOf([row])),
    );

  /** The organisation, where one is named, is on the shared record. */
  async function checkOrganisation(tx: Tx, organisationId: string | null) {
    if (organisationId === null) return;
    if (!(await deps.organisations(tx, [organisationId])).has(organisationId)) {
      throw field('organisationId', governanceMessages.organisation);
    }
  }

  /** The person, who must still be one to write about. */
  async function currentPerson(tx: Tx, personId: string): Promise<PersonLabel | undefined> {
    const person = (await deps.people(tx, [personId])).get(personId);
    if (person !== undefined && !person.current) {
      throw deps.refuse(409, governanceRefusals.personGone);
    }
    return person;
  }

  /** Tells whoever gave this person a review, once an interest that holds is linked to its applicant. */
  async function tellOfReviews(tx: Tx, context: PersonalContext, row: InterestRow): Promise<void> {
    const today = await todayFor(deps, tx);
    if (row.organisation_id === null || row.declared_on > today) return;
    if (row.ended_on !== null && row.ended_on < today) return;
    // Their access to the trustees' pages may name an account their own record does not.
    const access = await governanceDb(tx)
      .selectFrom('governance.trustee_access')
      .select('membership_id')
      .where('person_id', '=', row.person_id)
      .where('membership_id', 'is not', null)
      .execute();
    await deps.tellOfReviews?.(tx, context, {
      personId: row.person_id,
      membershipIds: access.flatMap(({ membership_id: id }) => (id === null ? [] : [id])),
      organisationId: row.organisation_id,
    });
  }

  async function listInterests({ tx, context }: Args<object>): Promise<InterestList> {
    const rows = await selectInterests(governanceDb(tx))
      .orderBy((eb) => eb('ended_on', 'is not', null))
      .orderBy('declared_on', 'desc')
      .orderBy('created_at', 'desc')
      .orderBy('id')
      .execute();
    const people = await deps.people(
      tx,
      rows.map((row) => row.person_id),
    );
    const organisations = await deps.organisations(tx, organisationIdsOf(rows));
    for (const row of rows) {
      await context.audit.read({
        action: 'governance.declared_interest.viewed',
        entityId: row.id,
      });
    }
    return { interests: rows.map((row) => toInterest(row, people, organisations)) };
  }

  /** For a replay of the record: the interest as it reads now. */
  const getInterest = async ({ tx, input }: Args<InterestParams>): Promise<Interest> =>
    named(tx, await readInterest(tx, input.params.interestId));

  async function createInterest({
    tx,
    context,
    input,
  }: Personal<{ body: InterestInput }>): Promise<Interest> {
    const actor = context.membership.id;
    const { personId } = input.body;
    if ((await currentPerson(tx, personId)) === undefined) {
      throw field('personId', governanceMessages.person);
    }
    await checkOrganisation(tx, input.body.organisationId);
    const values = written(input.body);
    const { id } = await governanceDb(tx)
      .insertInto('governance.declared_interest')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        person_id: personId,
        ...values,
        created_by: actor,
        updated_by: actor,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'governance.declared_interest.recorded',
      entityId: id,
      changes: changesBetween('governance.declared_interest', {}, values, UNKEPT),
    });
    const row = await readInterest(tx, id);
    await tellOfReviews(tx, context, row);
    return named(tx, row);
  }

  async function updateInterest({
    tx,
    context,
    input,
  }: Personal<InterestParams & { body: InterestUpdate }>): Promise<Interest> {
    const { interestId } = input.params;
    const found = await readInterest(tx, interestId, true);
    await currentPerson(tx, found.person_id);
    await checkOrganisation(tx, input.body.organisationId);
    const values = written(input.body);
    const changes = changesBetween('governance.declared_interest', { ...found }, values, UNKEPT);
    if (Object.keys(changes).length === 0) return named(tx, found);
    await governanceDb(tx)
      .updateTable('governance.declared_interest')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', interestId)
      .execute();
    await context.audit.record({
      action: 'governance.declared_interest.changed',
      entityId: interestId,
      changes,
    });
    const row = await readInterest(tx, interestId);
    if (row.organisation_id !== found.organisation_id) await tellOfReviews(tx, context, row);
    return named(tx, row);
  }

  async function removeInterest({ tx, context, input }: Args<InterestParams>): Promise<undefined> {
    const { interestId } = input.params;
    const found = await readInterest(tx, interestId, true);
    const weighed = await governanceDb(tx)
      .selectFrom('governance.vote')
      .select('id')
      .where('conflict_interest_id', '=', interestId)
      .limit(1)
      .executeTakeFirst();
    const answered = await governanceDb(tx)
      .selectFrom('governance.proposal_answer')
      .select('id')
      .where('conflict_interest_id', '=', interestId)
      .limit(1)
      .executeTakeFirst();
    if (weighed !== undefined || answered !== undefined)
      throw deps.refuse(409, governanceRefusals.interestWeighed);
    // Before the delete: the event's subject is read from the row.
    await context.audit.record({
      action: 'governance.declared_interest.removed',
      entityId: interestId,
      changes: {
        'governance.declared_interest.declared_on': { before: found.declared_on },
        'governance.declared_interest.ended_on': { before: found.ended_on },
      },
    });
    await governanceDb(tx)
      .deleteFrom('governance.declared_interest')
      .where('id', '=', interestId)
      .execute();
    return undefined;
  }

  return { listInterests, getInterest, createInterest, updateInterest, removeInterest };
}
