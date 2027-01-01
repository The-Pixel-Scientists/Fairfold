// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Members: finding them, one member's page, adding someone who belongs
// already, and the changes staff make. Staff lapse the people past the time
// allowed to renew and record who left. Nothing here does either by itself.

import { addDays } from '@pixel-scientists/domain/platform';

import type {
  Contact,
  Done,
  LeaveInput,
  Member,
  MemberChange,
  MemberChoices,
  MemberInput,
  MemberPage,
  MemberQuery,
  OrganisationContacts,
  OrganisationsFound,
  PartyKind,
  PartyMembership,
  Term,
} from '../contracts/index.ts';
import { formatWhen } from '../contracts/index.ts';
import { applicationReads } from './application-rows.ts';
import { eventReads } from './event-reads.ts';
import { billing } from './billing.ts';
import {
  constraintOf,
  currencyOf,
  helpers,
  iso,
  membershipDb,
  PAGE,
  paged,
  pastMoment,
  tenant,
  unique,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { certificates, hasCertificate } from './certificates.ts';
import { doneIn } from './development-reads.ts';
import { leavingReads } from './leaving.ts';
import { aboutCaller } from './own.ts';
import {
  atStanding,
  dueToRenew,
  latestOf,
  memberReads,
  memberRows,
  partyIdOf,
  type MemberRow,
} from './rows.ts';
import {
  gradesById,
  inUse,
  readGrades,
  readLists,
  readRules,
  suits,
  type GradeRow,
} from './settings.ts';
import { canRenewNow, developmentYear, termFrom } from './terms.ts';
import { withdrawing } from './withdrawing.ts';

export interface OnMember<P = object> {
  readonly params: { memberId: string } & P;
}

/** The furthest ahead a term may end when someone is brought in with one. */
const MOST_DAYS_AHEAD = 366 * 10;

/** Organisations a search offers at once. */
const FOUND = 20;

export async function termsOf(tx: Tx, memberId: string): Promise<Term[]> {
  const rows = await membershipDb(tx)
    .selectFrom('membership.term as t')
    .innerJoin('membership.grade as g', 'g.id', 't.grade_id')
    .select((eb) => [
      't.id',
      't.grade_id',
      'g.name',
      eb.cast<string>('t.starts_on', 'text').as('starts'),
      eb.cast<string | null>('t.ends_on', 'text').as('ends'),
    ])
    .where('t.member_id', '=', memberId)
    .orderBy('t.starts_on', 'desc')
    .execute();
  return rows.map((row) => ({
    id: row.id,
    grade: { id: row.grade_id, name: row.name },
    startsOn: row.starts,
    endsOn: row.ends,
  }));
}

export function memberHandlers(deps: MembershipDependencies) {
  const { refuse, field, place, today: todayFor } = helpers(deps);
  const reads = memberReads(deps);
  const certificate = certificates(deps);
  const events = eventReads(deps);
  const leaving = leavingReads(deps);
  const bills = billing(deps);
  const { summaries: applicationSummaries, applicationRows } = applicationReads(deps);
  const { withdrawOpen } = withdrawing(deps);

  /** What standing is worked out by, whether or not membership is set up. */
  async function clock(tx: Tx): Promise<{ today: string; graceDays: number }> {
    return { today: await todayFor(tx), graceDays: (await readRules(tx))?.grace_days ?? 0 };
  }

  async function contactsOn(tx: Tx, row: MemberRow): Promise<Contact[]> {
    if (row.organisation_id === null) return [];
    const contacts = await membershipDb(tx)
      .selectFrom('membership.contact')
      .select('person_id')
      .where('member_id', '=', row.id)
      .orderBy('created_at')
      .execute();
    const names = await deps.people(
      tx,
      contacts.map((contact) => contact.person_id),
    );
    const found: Contact[] = [];
    for (const { person_id: personId } of contacts) {
      found.push({
        personId,
        name: names.get(personId)?.name ?? null,
        current: await deps.isContact(tx, personId, row.organisation_id),
      });
    }
    return found;
  }

  async function toMember(tx: Tx, memberId: string): Promise<Member> {
    const db = membershipDb(tx);
    const row = await memberRows(tx).where('m.id', '=', memberId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const at = await clock(tx);
    const [summary] = await reads.summaries(tx, [row], at);
    if (summary === undefined) throw deps.notFound();
    const rules = await readRules(tx);
    const grade = (await gradesById(tx)).get(row.grade_id);
    const lists = await readLists(tx);
    const applications = await applicationRows(tx)
      .where('a.member_id', '=', memberId)
      .orderBy('a.created_at', 'desc')
      .limit(PAGE)
      .execute();
    const emails = await db
      .selectFrom('membership.notice')
      .select(['id', 'kind', 'status', 'created_at'])
      .where('member_id', '=', memberId)
      .orderBy('created_at', 'desc')
      .limit(20)
      .execute();
    const listed = await db
      .selectFrom('membership.directory_entry')
      .select('shown')
      .where('member_id', '=', memberId)
      .executeTakeFirst();
    const renewalAsked = await bills.renewalOpen(tx, memberId);
    const year = rules === null ? null : developmentYear(at.today, rules.development_month);
    return {
      ...summary,
      currency: rules?.currency ?? (await currencyOf(tx)),
      postNominals: grade?.postNominals ?? '',
      endedOn: row.ended_on,
      leavingReason: lists.find((item) => item.id === row.leaving_reason_id)?.name ?? null,
      // Somebody who came back after it was cleared has begun a new record.
      clearedOn: row.status === 'member' ? null : row.cleared_on,
      note: row.note,
      updatedAt: iso(row.updated_at),
      contacts: await contactsOn(tx, row),
      terms: await termsOf(tx, memberId),
      applications: await applicationSummaries(tx, applications),
      renewalAsked,
      canRenew:
        row.status === 'member' &&
        !renewalAsked &&
        canRenewNow(latestOf(row), at.today, rules?.renew_days ?? 0),
      places: await events.placesOf(tx, deps.people, memberId, 20),
      leaving: await leaving(tx, memberId, at.today),
      listed: listed?.shown ?? false,
      certificate: summary.party.current && hasCertificate(row, rules, at.today),
      development:
        rules?.development === true && year !== null && row.person_id !== null
          ? {
              done: (await doneIn(tx, [memberId], year)).get(memberId) ?? 0,
              target: grade?.developmentTarget ?? null,
              unit: rules.development_unit,
            }
          : null,
      emails: emails.map((email) => ({
        id: email.id,
        kind: email.kind,
        status: email.status as Member['emails'][number]['status'],
        at: iso(email.created_at),
      })),
    };
  }

  async function searchMembers({ tx, input }: Args<{ body: MemberQuery }>): Promise<MemberPage> {
    const { words, grade, standing, kind, owing, waiting, cursor } = input.body;
    const after = place(cursor);
    const at = await clock(tx);
    const matching =
      words === undefined || words === '' ? null : await deps.partiesMatching(tx, words);
    let query = memberRows(tx);
    if (words !== undefined && matching !== null) {
      query = query.where((eb) =>
        eb.or([
          eb('m.number', '=', words),
          ...(matching.length === 0
            ? []
            : [
                eb('m.person_id', 'in', [...matching]),
                eb('m.organisation_id', 'in', [...matching]),
              ]),
        ]),
      );
    }
    if (grade !== undefined) query = query.where('m.grade_id', '=', grade);
    if (standing !== undefined) query = atStanding(query, standing, at.today, at.graceDays);
    if (kind !== undefined) {
      query = query.where(kind === 'person' ? 'm.person_id' : 'm.organisation_id', 'is not', null);
    }
    if (owing === true) {
      query = query.where((eb) =>
        eb.exists(
          eb
            .selectFrom('membership.charge as c')
            .select('c.id')
            .whereRef('c.member_id', '=', 'm.id')
            .where('c.status', '=', 'open'),
        ),
      );
    }
    if (waiting === 'renewal') {
      query = dueToRenew(query, at.today, (await readRules(tx))?.renew_days ?? 0);
    }
    if (waiting === 'contact') {
      const ids = await reads.withoutContact(tx);
      query = query.where((eb) => (ids.length === 0 ? eb.lit(false) : eb('m.id', 'in', ids)));
    }
    const { total } = await query
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    const rows = await (
      after === null
        ? query
        : query.where((eb) => pastMoment(eb, 'm.created_at', 'm.id', after, 'newest'))
    )
      .orderBy((eb) => eb.fn('date_trunc', [eb.val('milliseconds'), 'm.created_at']), 'desc')
      .orderBy('m.id')
      .limit(PAGE + 1)
      .execute();
    const { items, nextCursor } = paged(rows, (row) => ({ at: iso(row.created_at), id: row.id }));
    return {
      items: await reads.summaries(tx, items, at),
      total: Number(total),
      nextCursor,
      currency: (await readRules(tx))?.currency ?? (await currencyOf(tx)),
    };
  }

  async function getMemberChoices({ tx, context }: Args<unknown>): Promise<MemberChoices> {
    const today = await todayFor(tx);
    const rules = await readRules(tx);
    const lists = await readLists(tx);
    return {
      grades: (await readGrades(tx))
        .filter((grade) => !grade.archived)
        .map(({ id, name, who, months, priceMinor, joiningMinor }) => ({
          id,
          name,
          who,
          months,
          priceMinor,
          joiningMinor,
        })),
      leavingReasons: inUse(lists, 'leaving_reason'),
      paymentMethods: inUse(lists, 'payment_method'),
      writeOffReasons: inUse(lists, 'write_off_reason'),
      activityKinds: inUse(lists, 'activity_kind'),
      currency: rules?.currency ?? (await currencyOf(tx)),
      mayAddPeople: deps.mayAddPeople(context),
      nextNumber: rules === null ? '' : `${rules.number_prefix}${rules.next_number}`,
      today,
      developmentStarts:
        rules?.development === true
          ? developmentYear(today, rules.development_month).startsOn
          : null,
    };
  }

  async function findOrganisationsToJoin({
    tx,
    input,
  }: Args<{ body: { words: string } }>): Promise<OrganisationsFound> {
    const found = await deps.organisations(tx, await deps.partiesMatching(tx, input.body.words));
    return {
      organisations: [...found]
        .flatMap(([id, { name, current }]) => (name === null || !current ? [] : [{ id, name }]))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
        .slice(0, FOUND),
    };
  }

  async function listOrganisationContacts({
    tx,
    input,
  }: Args<{ params: { organisationId: string } }>): Promise<OrganisationContacts> {
    const { organisationId } = input.params;
    if ((await deps.organisations(tx, [organisationId])).get(organisationId)?.current !== true) {
      throw deps.notFound();
    }
    const contacts = await deps.contactsOf(tx, [organisationId]);
    const people = await deps.people(tx, contacts.get(organisationId) ?? []);
    return {
      people: [...people]
        .flatMap(([id, { name, current }]) => (name === null || !current ? [] : [{ id, name }]))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    };
  }

  /** The grade someone asked for, in use and for someone of their kind. */
  async function gradeFor(tx: Tx, gradeId: string, kind: PartyKind): Promise<GradeRow> {
    const grade = (await gradesById(tx)).get(gradeId);
    if (grade === undefined || grade.archived) throw field('gradeId', 'gradeGone');
    if (!suits(grade.who, kind)) throw field('gradeId', 'gradeWho');
    return grade;
  }

  /** Checks a party is in the shared record, and that the people named look after it. */
  async function checkParty(
    tx: Tx,
    input: {
      readonly kind: PartyKind;
      readonly partyId: string;
      readonly contactIds: readonly string[];
    },
  ): Promise<void> {
    const person = input.kind === 'person';
    const found = await (person ? deps.people : deps.organisations)(tx, [input.partyId]);
    if (found.get(input.partyId)?.current !== true) {
      throw field('partyId', person ? 'noPerson' : 'noOrganisation');
    }
    if (person && input.contactIds.length > 0) throw field('contactIds', 'noContact');
    await checkContacts(tx, input.partyId, input.contactIds);
  }

  async function checkContacts(
    tx: Tx,
    organisationId: string,
    personIds: readonly string[],
  ): Promise<void> {
    for (const personId of unique(personIds)) {
      if (!(await deps.isContact(tx, personId, organisationId))) {
        throw field('contactIds', 'noContact');
      }
    }
  }

  /** The people who look after an organisation's membership, written over those there were. */
  async function writeContacts(
    tx: Tx,
    context: MembershipContext,
    memberId: string,
    personIds: readonly string[],
  ): Promise<void> {
    const db = membershipDb(tx);
    const wanted = unique(personIds);
    await db
      .deleteFrom('membership.contact')
      .where('member_id', '=', memberId)
      .$if(wanted.length > 0, (query) => query.where('person_id', 'not in', wanted))
      .execute();
    if (wanted.length === 0) return;
    await db
      .insertInto('membership.contact')
      .values((eb) =>
        wanted.map((personId) => ({
          tenant_id: tenant(eb),
          member_id: memberId,
          person_id: personId,
          created_by: context.membership.id,
        })),
      )
      .onConflict((oc) => oc.columns(['tenant_id', 'member_id', 'person_id']).doNothing())
      .execute();
  }

  /** Someone's own member row, held, or null for someone who has never had one. */
  async function heldFor(tx: Tx, kind: PartyKind, partyId: string): Promise<MemberRow | null> {
    const held = await membershipDb(tx)
      .selectFrom('membership.member')
      .select('id')
      .where(kind === 'person' ? 'person_id' : 'organisation_id', '=', partyId)
      .executeTakeFirst();
    return held === undefined ? null : reads.hold(tx, held.id);
  }

  /** Refuses a term nobody could be part way through, naming its field under `at`. */
  function checkTerm(today: string, term: Pick<MemberInput, 'joinedOn' | 'endsOn'>, at = ''): void {
    if (term.joinedOn > today) throw field(`${at}joinedOn`, 'paidAhead');
    if (term.endsOn !== null && term.endsOn > addDays(today, MOST_DAYS_AHEAD)) {
      throw field(`${at}endsOn`, 'termLong');
    }
  }

  /** Adds someone who is a member already, with the term they are in. The caller has checked them. */
  async function bringIn(
    tx: Tx,
    context: MembershipContext,
    who: Omit<MemberInput, 'contactIds'>,
  ): Promise<string> {
    const by = context.membership.id;
    const number = who.number ?? (await bills.takeNumber(tx));
    const { id } = await membershipDb(tx)
      .insertInto('membership.member')
      .values((eb) => ({
        tenant_id: tenant(eb),
        [who.kind === 'person' ? 'person_id' : 'organisation_id']: who.partyId,
        number,
        status: 'member',
        grade_id: who.gradeId,
        joined_on: who.joinedOn,
        note: who.note,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'membership.member.added', entityId: id });
    await bills.startTerm(tx, context, id, who.gradeId, {
      startsOn: who.startsOn,
      endsOn: who.endsOn,
    });
    return id;
  }

  async function addMembershipMember({
    tx,
    context,
    input,
  }: Args<{ body: MemberInput }>): Promise<Member> {
    const { body } = input;
    await bills.rulesNow(tx);
    await gradeFor(tx, body.gradeId, body.kind);
    await checkParty(tx, body);
    checkTerm(await todayFor(tx), body);
    // They apply on the portal, as anyone does, and somebody else answers.
    const self = await deps.personFor(tx, context.session.userId);
    if (self !== null && (body.partyId === self || body.contactIds.includes(self))) {
      throw refuse('ownRecord');
    }
    if ((await heldFor(tx, body.kind, body.partyId)) !== null) {
      throw field('partyId', 'alreadyMember');
    }
    let id: string;
    try {
      id = await bringIn(tx, context, body);
    } catch (error) {
      if (constraintOf(error) === 'member_tenant_id_number_key') {
        throw field('number', 'numberTaken');
      }
      throw error;
    }
    await writeContacts(tx, context, id, body.contactIds);
    return toMember(tx, id);
  }

  async function getMembershipMember({ tx, context, input }: Args<OnMember>): Promise<Member> {
    const member = await toMember(tx, input.params.memberId);
    await context.audit.read({ action: 'membership.member.read', entityId: member.id });
    return member;
  }

  async function downloadMemberCertificate({ tx, context, input }: Args<OnMember>) {
    const { memberId } = input.params;
    const row = await memberRows(tx).where('m.id', '=', memberId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const pdf = await certificate(tx, row);
    await context.audit.read({ action: 'membership.member.read', entityId: memberId });
    return pdf;
  }

  async function updateMembershipMember({
    tx,
    context,
    input,
  }: Args<OnMember & { body: MemberChange }>): Promise<Member> {
    const { note, contactIds } = input.body;
    const row = await reads.hold(tx, input.params.memberId);
    if (row.organisation_id === null) {
      if (contactIds.length > 0) throw field('contactIds', 'noContact');
    } else {
      // Someone who has stopped being a contact stays on the list until staff take them off it.
      const known = new Set((await contactsOn(tx, row)).map((contact) => contact.personId));
      await checkContacts(
        tx,
        row.organisation_id,
        contactIds.filter((personId) => !known.has(personId)),
      );
      await writeContacts(tx, context, row.id, contactIds);
    }
    await membershipDb(tx)
      .updateTable('membership.member')
      .set({ note, updated_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({ action: 'membership.member.changed', entityId: row.id });
    return toMember(tx, row.id);
  }

  /**
   * Moves a member to another grade from today. The term they are in is
   * split, so the record keeps which grade they held and when. It asks for
   * nothing: a grade's price is for the next term, and staff can ask for a
   * difference themselves.
   */
  async function changeGrade(
    tx: Tx,
    context: MembershipContext,
    row: MemberRow,
    grade: GradeRow,
  ): Promise<void> {
    const db = membershipDb(tx);
    const by = context.membership.id;
    const today = await todayFor(tx);
    const rules = await bills.rulesNow(tx);
    await db
      .updateTable('membership.member')
      .set({ grade_id: grade.id, updated_by: by })
      .where('id', '=', row.id)
      .execute();
    const term = await db
      .selectFrom('membership.term')
      .select((eb) => [
        'id',
        eb.cast<string>('starts_on', 'text').as('starts'),
        eb.cast<string | null>('ends_on', 'text').as('ends'),
      ])
      .where('member_id', '=', row.id)
      .where('starts_on', '<=', today)
      .where((eb) => eb.or([eb('ends_on', 'is', null), eb('ends_on', '>=', today)]))
      .executeTakeFirst();
    if (term !== undefined && term.starts < today) {
      await db
        .updateTable('membership.term')
        .set({ ends_on: addDays(today, -1), updated_by: by })
        .where('id', '=', term.id)
        .execute();
      await bills.startTerm(tx, context, row.id, grade.id, {
        startsOn: today,
        // A term for life ends once the grade is no longer one for life.
        endsOn: term.ends ?? termFrom(today, grade.months, rules).endsOn,
      });
    }
    // Any term from today on, and any renewal still to pay, is for the new grade.
    await db
      .updateTable('membership.term')
      .set({ grade_id: grade.id, updated_by: by })
      .where('member_id', '=', row.id)
      .where('starts_on', '>=', today)
      .where('grade_id', '!=', grade.id)
      .execute();
    if (term?.starts === today && term.ends === null && grade.months !== null) {
      await db
        .updateTable('membership.term')
        .set({ ends_on: termFrom(today, grade.months, rules).endsOn, updated_by: by })
        .where('id', '=', term.id)
        .execute();
    }
    await bills.repriceRenewal(tx, context, row, grade);
    await context.audit.record({
      action: 'membership.member.grade_changed',
      entityId: row.id,
      changes: { 'membership.member.grade_id': { before: row.grade_id, after: grade.id } },
    });
  }

  async function changeMemberGrade({
    tx,
    context,
    input,
  }: Args<OnMember & { body: { gradeId: string } }>): Promise<Member> {
    const row = await reads.hold(tx, input.params.memberId);
    if (row.status !== 'member') throw refuse('notMember');
    if ((await aboutCaller(deps)(tx, context, [row])).size > 0) throw refuse('ownRecord');
    const grade = await gradeFor(tx, input.body.gradeId, partyIdOf(row).kind);
    if (grade.id === row.grade_id) throw field('gradeId', 'sameGrade');
    await changeGrade(tx, context, row, grade);
    return toMember(tx, row.id);
  }

  /** Ends a membership: the term stops that day, and money for a term that never started is dropped. */
  async function end(
    tx: Tx,
    context: MembershipContext,
    row: MemberRow,
    how: {
      readonly status: 'lapsed' | 'left';
      readonly on: string;
      readonly reasonId: string | null;
    },
  ): Promise<void> {
    const db = membershipDb(tx);
    const by = context.membership.id;
    // A term still to come goes. What was paid for it stays on the record, for staff to refund.
    const ahead = await db
      .selectFrom('membership.term')
      .select((eb) => [
        'id',
        eb.cast<string>('starts_on', 'text').as('starts'),
        eb.cast<string | null>('ends_on', 'text').as('ends'),
      ])
      .where('member_id', '=', row.id)
      .where('starts_on', '>', how.on)
      .orderBy('starts_on')
      .execute();
    const ending = await db
      .selectFrom('membership.term')
      .select((eb) => eb.cast<string | null>('ends_on', 'text').as('ends'))
      .where('member_id', '=', row.id)
      .where('starts_on', '<=', how.on)
      .where((eb) => eb.or([eb('ends_on', 'is', null), eb('ends_on', '>', how.on)]))
      .executeTakeFirst();
    if (ahead.length > 0) {
      const ids = ahead.map((term) => term.id);
      await db
        .updateTable('membership.charge')
        .set({ term_id: null, updated_by: by })
        .where('term_id', 'in', ids)
        .execute();
      // The emails about it stay on the record too, without the term they were about.
      await db
        .updateTable('membership.notice')
        .set({ term_id: null, step: null })
        .where('term_id', 'in', ids)
        .execute();
      await db.deleteFrom('membership.term').where('id', 'in', ids).execute();
    }
    await db
      .updateTable('membership.term')
      .set({ ends_on: how.on, updated_by: by })
      .where('member_id', '=', row.id)
      .where((eb) => eb.or([eb('ends_on', 'is', null), eb('ends_on', '>', how.on)]))
      .execute();
    await db
      .updateTable('membership.member')
      .set({
        status: how.status,
        ended_on: how.on,
        leaving_reason_id: how.reasonId,
        updated_by: by,
      })
      .where('id', '=', row.id)
      .execute();
    await bills.dropUnstarted(tx, context, row.id);
    // A change of grade they had asked for goes with the membership.
    await withdrawOpen(tx, context, row.id);
    await context.audit.record({
      action: how.status === 'left' ? 'membership.member.left' : 'membership.member.lapsed',
      entityId: row.id,
      changes: {
        'membership.member.status': { before: row.status, after: how.status },
        'membership.member.ended_on': { after: how.on },
        ...(ending === undefined
          ? {}
          : { 'membership.term.ends_on': { before: ending.ends ?? 'For life', after: how.on } }),
        ...(ahead.length === 0
          ? {}
          : {
              'membership.term.starts_on': {
                before: ahead.map(({ starts, ends }) =>
                  formatWhen({ startsOn: starts, endsOn: ends, startsTime: null, endsTime: null }),
                ),
                after: null,
              },
            }),
      },
    });
  }

  async function recordLeaving(
    tx: Tx,
    context: MembershipContext,
    row: MemberRow,
    { leftOn, reasonId }: LeaveInput,
  ): Promise<void> {
    if (row.status !== 'member') throw refuse('notMember');
    // The terms from before they came back are history, and leaving again does not change them.
    if (leftOn > (await todayFor(tx)) || leftOn < (row.returned_on ?? row.joined_on ?? '')) {
      throw field('leftOn', 'leftEarly');
    }
    if (
      reasonId !== null &&
      !inUse(await readLists(tx), 'leaving_reason').some((reason) => reason.id === reasonId)
    ) {
      throw field('reasonId', 'itemGone');
    }
    await end(tx, context, row, { status: 'left', on: leftOn, reasonId });
  }

  async function recordMemberLeaving({
    tx,
    context,
    input,
  }: Args<OnMember & { body: LeaveInput }>): Promise<Member> {
    const row = await reads.hold(tx, input.params.memberId);
    await recordLeaving(tx, context, row, input.body);
    await bills.tell(tx, context, row, 'ended');
    return toMember(tx, row.id);
  }

  /** Whether a member's next term could be asked for now. */
  async function readyToRenew(tx: Tx, row: MemberRow, renewDays: number): Promise<boolean> {
    return (
      row.status === 'member' &&
      canRenewNow(latestOf(row), await todayFor(tx), renewDays) &&
      !(await bills.renewalOpen(tx, row.id))
    );
  }

  async function renewMembers({
    tx,
    context,
    input,
  }: Args<{ body: { memberIds: string[] } }>): Promise<Done> {
    const rules = await bills.rulesNow(tx);
    const grades = await gradesById(tx);
    const rows = await reads.holdAll(tx, input.body.memberIds);
    let done = 0;
    for (const row of rows) {
      const grade = grades.get(row.grade_id);
      if (grade === undefined || !(await readyToRenew(tx, row, rules.renew_days))) continue;
      await bills.nextTerm(tx, context, row, grade, rules);
      await bills.tell(tx, context, row, 'charge');
      done += 1;
    }
    return { done, skipped: unique(input.body.memberIds).length - done };
  }

  async function lapseMembers({
    tx,
    context,
    input,
  }: Args<{ body: { memberIds: string[] } }>): Promise<Done> {
    const today = await todayFor(tx);
    const rows = await reads.holdAll(tx, input.body.memberIds);
    let done = 0;
    for (const row of rows) {
      const latest = latestOf(row);
      // Only someone whose term is over. One who never paid for a first term lapses from the day they joined, or came back.
      const lapses =
        row.status === 'member' && (latest.endsOn === null ? !latest.had : latest.endsOn < today);
      if (!lapses) continue;
      await end(tx, context, row, {
        status: 'lapsed',
        on: latest.endsOn ?? row.returned_on ?? row.joined_on ?? today,
        reasonId: null,
      });
      await bills.tell(tx, context, row, 'ended');
      done += 1;
    }
    return { done, skipped: unique(input.body.memberIds).length - done };
  }

  async function readPartyMembership({
    tx,
    input,
  }: Args<{ body: { kind: PartyKind; partyId: string } }>): Promise<PartyMembership> {
    const { kind, partyId } = input.body;
    const rows = await memberRows(tx)
      .where((eb) =>
        kind === 'organisation'
          ? eb('m.organisation_id', '=', partyId)
          : eb.or([
              eb('m.person_id', '=', partyId),
              eb.exists(
                eb
                  .selectFrom('membership.contact as c')
                  .select('c.id')
                  .whereRef('c.member_id', '=', 'm.id')
                  .where('c.person_id', '=', partyId),
              ),
            ]),
      )
      .orderBy('m.created_at')
      .limit(PAGE)
      .execute();
    return {
      members: await reads.summaries(tx, rows, await clock(tx)),
      currency: (await readRules(tx))?.currency ?? (await currencyOf(tx)),
    };
  }

  return {
    handlers: {
      searchMembers,
      getMemberChoices,
      findOrganisationsToJoin,
      listOrganisationContacts,
      addMembershipMember,
      getMembershipMember,
      downloadMemberCertificate,
      updateMembershipMember,
      changeMemberGrade,
      recordMemberLeaving,
      renewMembers,
      lapseMembers,
      readPartyMembership,
    },
    clock,
    toMember,
    gradeFor,
    checkParty,
    writeContacts,
    heldFor,
    checkTerm,
    bringIn,
    changeGrade,
    recordLeaving,
    readyToRenew,
  };
}
