// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own side, on the portal: applying, what they owe, renewing,
// leaving, events and the directory. The person is always the session's
// (rule 6), so a membership they may not reach reads as missing. Staff's
// notes, and who decided what, are never here.

import { addDays, addMonths } from '@pixel-scientists/domain/platform';

import type {
  BookMine,
  DirectoryEntryInput,
  DirectoryPage,
  DirectoryQuery,
  GradeOnOffer,
  GradeState,
  JoinInput,
  JoinState,
  LeaveMine,
  MyCharge,
  MyEvent,
  MyEvents,
  MyMembership,
  MyMemberships,
} from '../contracts/index.ts';
import { membershipRefusals } from '../contracts/index.ts';
import { applicationReads, OPEN } from './application-rows.ts';
import { applicationHandlers } from './applications.ts';
import { billing } from './billing.ts';
import {
  currencyOf,
  helpers,
  iso,
  isoOrNull,
  membershipDb,
  tenant,
  unique,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { reviewsOf } from './development-reads.ts';
import { membersDirectory } from './directory.ts';
import { certificates, hasCertificate } from './certificates.ts';
import { cameAs, canBook, eventReads, isOver, placesLeft, type FullEvent } from './event-reads.ts';
import { memberEventHandlers, type OnEvent } from './events.ts';
import { leavingReads } from './leaving.ts';
import { memberHandlers, termsOf, type OnMember } from './members.ts';
import { moneyHandlers } from './money.ts';
import { ownMemberships } from './own.ts';
import { latestOf, memberReads, memberRows, standingFor, type MemberRow } from './rows.ts';
import {
  gradesById,
  inUse,
  readGrades,
  readLists,
  readRules,
  suits,
  type GradeRow,
  type RulesRow,
} from './settings.ts';
import { inGoodStanding, nextTermOf, yearOf } from './terms.ts';

/** Past events a member reads back at once. */
const PAST_EVENTS = 50;

const onOffer = (grade: GradeRow): GradeOnOffer => ({
  id: grade.id,
  name: grade.name,
  who: grade.who,
  summary: grade.summary,
  criteria: grade.criteria,
  postNominals: grade.postNominals,
  priceMinor: grade.priceMinor,
  joiningMinor: grade.joiningMinor,
  months: grade.months,
});

const NOTHING: DirectoryEntryInput = {
  shown: false,
  forAnyone: false,
  about: '',
  place: '',
  link: '',
  showEmail: false,
  interestIds: [],
};

export function portalHandlers(deps: MembershipDependencies) {
  const { refuse, field, now, today: todayFor } = helpers(deps);
  const { reach, one } = ownMemberships(deps);
  const { applicationRows } = applicationReads(deps);
  const reads = memberReads(deps);
  const bills = billing(deps);
  const members = memberHandlers(deps);
  const certificate = certificates(deps);
  const applications = applicationHandlers(deps);
  const money = moneyHandlers(deps);
  const events = eventReads(deps);
  const places = memberEventHandlers(deps);
  const leaving = leavingReads(deps);

  /** What a membership has been asked for, as the member reads it: soonest due first. */
  async function chargesOf(tx: Tx, memberIds: readonly string[], today: string) {
    const found = new Map<string, MyCharge[]>();
    if (memberIds.length === 0) return found;
    const rows = await money
      .chargeRows(tx)
      .where('c.member_id', 'in', [...memberIds])
      .where('c.status', '!=', 'cancelled')
      .where((eb) =>
        eb.or([eb('c.settled_on', 'is', null), eb('c.settled_on', '>=', addMonths(today, -24))]),
      )
      .orderBy('c.due_on')
      .orderBy('c.id')
      .execute();
    for (const row of rows) {
      found.set(row.member_id, [...(found.get(row.member_id) ?? []), money.toMyCharge(row, today)]);
    }
    return found;
  }

  /** The latest application on a member row, while it is waiting or its answer is news. */
  async function applicationOf(tx: Tx, memberId: string): Promise<MyMembership['application']> {
    const row = await applicationRows(tx)
      .where('a.member_id', '=', memberId)
      .where('a.status', '!=', 'withdrawn')
      .orderBy('a.created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
    if (row === undefined) return null;
    const since = addMonths(await todayFor(tx), -3);
    if (row.decided_at !== null && iso(row.decided_at).slice(0, 10) < since) return null;
    return {
      id: row.id,
      kind: row.kind,
      grade: row.grade_name,
      // That a colleague has been asked to agree is the organisation's own business.
      status: row.status === 'asked' ? 'waiting' : row.status,
      sentAt: iso(row.created_at),
      decidedAt: isoOrNull(row.decided_at),
      words: row.decision_words,
    };
  }

  async function entryOf(
    tx: Tx,
    memberId: string,
  ): Promise<NonNullable<MyMembership['directory']>> {
    const row = await membershipDb(tx)
      .selectFrom('membership.directory_entry')
      .select([
        'shown',
        'for_anyone',
        'about',
        'place',
        'link',
        'show_email',
        'interest_ids',
        'updated_at',
      ])
      .where('member_id', '=', memberId)
      .executeTakeFirst();
    if (row === undefined) return { ...NOTHING, updatedAt: null };
    return {
      shown: row.shown,
      forAnyone: row.for_anyone,
      about: row.about,
      place: row.place,
      link: row.link,
      showEmail: row.show_email,
      interestIds: row.interest_ids,
      updatedAt: iso(row.updated_at),
    };
  }

  async function toMine(
    tx: Tx,
    row: MemberRow,
    rules: RulesRow,
    charges: readonly MyCharge[],
    name: string | null,
  ): Promise<MyMembership> {
    const today = await todayFor(tx);
    const standing = standingFor(row, today, rules.grace_days);
    const grade = (await gradesById(tx)).get(row.grade_id);
    const latest = latestOf(row);
    const application = await applicationOf(tx, row.id);
    const open = application?.status === 'waiting';
    return {
      id: row.id,
      kind: row.person_id === null ? 'organisation' : 'person',
      name,
      number: row.number,
      standing,
      grade: { id: row.grade_id, name: row.grade_name },
      postNominals: grade?.postNominals ?? '',
      joinedOn: row.joined_on,
      endsOn: latest.endsOn,
      forLife: latest.had && latest.endsOn === null,
      graceUntil:
        standing === 'late' && latest.endsOn !== null
          ? addDays(latest.endsOn, rules.grace_days)
          : null,
      renewal: (await members.readyToRenew(tx, row, rules.renew_days))
        ? {
            priceMinor:
              grade === undefined ? 0 : nextTermOf(grade, latest, today, rules).priceMinor,
          }
        : null,
      application,
      owed: charges.filter((charge) => charge.status === 'open'),
      settled: charges.filter((charge) => charge.status !== 'open').reverse(),
      terms: await termsOf(tx, row.id),
      canChangeGrade: row.status === 'member' && !open,
      canLeave: row.status === 'member',
      leaving: await leaving(tx, row.id, today),
      certificate: hasCertificate(row, rules, today),
      directory:
        rules.directory === 'off' || row.status !== 'member' ? null : await entryOf(tx, row.id),
    };
  }

  async function memberships(tx: Tx, context: MembershipContext): Promise<MyMemberships> {
    const rules = await readRules(tx);
    const today = await todayFor(tx);
    if (rules === null) {
      return {
        setUp: false,
        intro: '',
        payWords: '',
        currency: await currencyOf(tx),
        today,
        memberships: [],
        directoryFor: 'off',
        canSearchDirectory: false,
        interests: [],
        leavingReasons: [],
        development: false,
        review: null,
      };
    }
    const { rows } = await reach(tx, context);
    const ids = rows.map((row) => row.id);
    const names = await reads.parties(tx, rows);
    const charges = await chargesOf(tx, ids, today);
    const lists = await readLists(tx);
    const directoryFor = rules.directory as MyMemberships['directoryFor'];
    const own = rows.find((row) => row.person_id !== null);
    const mine: MyMembership[] = [];
    for (const row of rows) {
      mine.push(
        await toMine(tx, row, rules, charges.get(row.id) ?? [], names.get(row.id)?.name ?? null),
      );
    }
    return {
      setUp: true,
      intro: rules.intro,
      payWords: rules.pay_words,
      currency: rules.currency,
      today,
      memberships: mine,
      directoryFor,
      canSearchDirectory: mayLook(rules, rows, today),
      interests: inUse(lists, 'interest'),
      leavingReasons: inUse(lists, 'leaving_reason'),
      development: rules.development && own !== undefined && own.joined_on !== null,
      review: own === undefined || !rules.development ? null : await reviewWaiting(tx, own.id),
    };
  }

  /** The review a member is in now, or one closed lately enough that its answer is news. */
  async function reviewWaiting(tx: Tx, memberId: string): Promise<MyMemberships['review']> {
    const lately = now().getTime() - 90 * 24 * 60 * 60 * 1000;
    const review = (await reviewsOf(tx, memberId)).find(
      (row) => row.closed_at === null || row.closed_at.getTime() > lately,
    );
    if (review === undefined) return null;
    return {
      id: review.id,
      title: review.title,
      words: review.words,
      replyBy: review.reply_by,
      status: review.status,
      answer: review.answer,
      year: yearOf(review.starts_on),
    };
  }

  const belongs = (rules: RulesRow, rows: readonly MemberRow[], today: string): boolean =>
    rows.some((row) => inGoodStanding(standingFor(row, today, rules.grace_days)));

  const mayLook = (rules: RulesRow, rows: readonly MemberRow[], today: string): boolean =>
    rules.directory === 'anyone' || (rules.directory === 'members' && belongs(rules, rows, today));

  const getMyMemberships = ({ tx, context }: Args<unknown>): Promise<MyMemberships> =>
    memberships(tx, context);

  async function getJoinState({ tx, context }: Args<unknown>): Promise<JoinState> {
    const rules = await readRules(tx);
    const grades = (await readGrades(tx)).filter((grade) => grade.open && !grade.archived);
    const personId = await deps.personFor(tx, context.session.userId);
    const organisations = personId === null ? [] : await deps.organisationsOf(tx, personId);
    const rows =
      personId === null
        ? []
        : await memberRows(tx)
            .where((eb) =>
              eb.or([
                eb('m.person_id', '=', personId),
                ...(organisations.length === 0
                  ? []
                  : [
                      eb(
                        'm.organisation_id',
                        'in',
                        organisations.map(({ id }) => id),
                      ),
                    ]),
              ]),
            )
            .execute();
    const waiting = new Set(
      rows.length === 0
        ? []
        : (
            await applicationRows(tx)
              .where(
                'a.member_id',
                'in',
                rows.map((row) => row.id),
              )
              .where('a.status', 'in', [...OPEN])
              .execute()
          ).map((row) => row.member_id),
    );
    const party = (
      kind: 'person' | 'organisation',
      organisationId: string | null,
      name: string | null,
    ): JoinState['parties'][number] => {
      const row = rows.find((one) =>
        organisationId === null ? one.person_id !== null : one.organisation_id === organisationId,
      );
      const state =
        row === undefined
          ? 'free'
          : waiting.has(row.id)
            ? 'waiting'
            : row.status === 'member'
              ? 'member'
              : 'free';
      return {
        kind,
        organisationId,
        name,
        state,
        gradeId: row?.status === 'member' ? row.grade_id : null,
      };
    };
    const own =
      personId === null ? null : ((await deps.people(tx, [personId])).get(personId)?.name ?? null);
    return {
      currency: rules?.currency ?? (await currencyOf(tx)),
      intro: rules?.intro ?? '',
      grades: rules === null ? [] : grades.map(onOffer),
      parties: [
        party('person', null, own),
        ...organisations.map(({ id, name }) => party('organisation', id, name)),
      ],
    };
  }

  /** A grade people may apply for on the portal now. */
  async function offered(tx: Tx, gradeId: string): Promise<GradeRow> {
    const grade = (await gradesById(tx)).get(gradeId);
    if (grade === undefined || grade.archived || !grade.open) throw deps.notFound();
    return grade;
  }

  /** Someone's latest answers to a form, unless an application was sent with them already. */
  async function freshAnswers(tx: Tx, formId: string, personId: string): Promise<string | null> {
    const responseId = await deps.forms.latestResponse(tx, formId, personId);
    if (responseId === null) return null;
    const used = await membershipDb(tx)
      .selectFrom('membership.application')
      .select('id')
      .where('response_id', '=', responseId)
      .executeTakeFirst();
    return used === undefined ? responseId : null;
  }

  /** The form a grade asks people to answer first, with the caller's answers for this application. */
  async function answersTo(
    tx: Tx,
    context: MembershipContext,
    grade: GradeRow,
  ): Promise<{ formId: string | null; responseId: string | null }> {
    if (grade.formId === null) return { formId: null, responseId: null };
    if (!(await deps.forms.takes(tx, grade.formId))) throw refuse('formNotOpen');
    const personId = await deps.personFor(tx, context.session.userId);
    return {
      formId: grade.formId,
      responseId: personId === null ? null : await freshAnswers(tx, grade.formId, personId),
    };
  }

  async function getGradeState({
    tx,
    context,
    input,
  }: Args<{ params: { gradeId: string } }>): Promise<GradeState> {
    const grade = await offered(tx, input.params.gradeId);
    const { formId, responseId } = await answersTo(tx, context, grade);
    return { grade: onOffer(grade), formId, answered: responseId !== null };
  }

  async function applyForMembership({
    tx,
    context,
    input,
  }: Args<{ body: JoinInput }>): Promise<MyMemberships> {
    const { gradeId, organisationId, message } = input.body;
    const { userId, email } = context.session;
    await bills.rulesNow(tx);
    const grade = (await gradesById(tx)).get(gradeId);
    if (grade === undefined || grade.archived || !grade.open)
      throw field('gradeId', 'gradeNotOpen');
    const kind = organisationId === null ? 'person' : 'organisation';
    if (!suits(grade.who, kind)) throw field('gradeId', 'gradeWho');
    const person = await deps.ensurePerson(tx, { userId, email: await email() });
    if (person.created) {
      await context.audit.record({ action: 'party.person.created', entityId: person.personId });
    }
    if (organisationId !== null) {
      const theirs = await deps.isContact(tx, person.personId, organisationId);
      if (!theirs) throw field('organisationId', 'notYours');
      const held = await members.heldFor(tx, 'organisation', organisationId);
      // An organisation that belongs already is changed by the people named as looking after it.
      if (held?.status === 'member') await one(tx, context, held.id);
    }
    const { formId, responseId } = await answersTo(tx, context, grade);
    if (formId !== null && responseId === null) throw refuse('answerFirst');
    const { id, memberId } = await applications.add(tx, context, {
      kind,
      partyId: organisationId ?? person.personId,
      grade,
      source: 'portal',
      message,
      responseId,
    });
    if (organisationId !== null) {
      await membershipDb(tx)
        .insertInto('membership.contact')
        .values((eb) => ({
          tenant_id: tenant(eb),
          member_id: memberId,
          person_id: person.personId,
          created_by: context.membership.id,
        }))
        .onConflict((oc) => oc.columns(['tenant_id', 'member_id', 'person_id']).doNothing())
        .execute();
    }
    await context.audit.record({ action: 'membership.application.sent', entityId: id });
    return memberships(tx, context);
  }

  async function withdrawMyMembershipApplication({
    tx,
    context,
    input,
  }: Args<OnMember>): Promise<MyMemberships> {
    const row = await one(tx, context, input.params.memberId);
    if (!(await applications.withdraw(tx, context, await reads.hold(tx, row.id)))) {
      throw refuse('decided');
    }
    return memberships(tx, context);
  }

  async function renewMyMembership({ tx, context, input }: Args<OnMember>): Promise<MyMemberships> {
    await one(tx, context, input.params.memberId);
    const rules = await bills.rulesNow(tx);
    const row = await reads.hold(tx, input.params.memberId);
    const grade = (await gradesById(tx)).get(row.grade_id);
    if (grade === undefined || !(await members.readyToRenew(tx, row, rules.renew_days))) {
      throw refuse('nothingToRenew');
    }
    await bills.nextTerm(tx, context, row, grade, rules);
    await bills.tell(tx, context, row, 'charge');
    return memberships(tx, context);
  }

  async function leaveMyMembership({
    tx,
    context,
    input,
  }: Args<OnMember & { body: LeaveMine }>): Promise<MyMemberships> {
    await one(tx, context, input.params.memberId);
    const row = await reads.hold(tx, input.params.memberId);
    await members.recordLeaving(tx, context, row, {
      leftOn: await todayFor(tx),
      reasonId: input.body.reasonId,
    });
    await bills.tell(tx, context, row, 'ended');
    return memberships(tx, context);
  }

  async function saveMyDirectoryEntry({
    tx,
    context,
    input,
  }: Args<OnMember & { body: DirectoryEntryInput }>): Promise<MyMemberships> {
    const { body } = input;
    const by = context.membership.id;
    const row = await one(tx, context, input.params.memberId);
    if ((await bills.rulesNow(tx)).directory === 'off') throw refuse('noDirectory');
    if (row.status !== 'member') throw refuse('notMember');
    const interestIds = unique(body.interestIds);
    const offeredNow = new Set(inUse(await readLists(tx), 'interest').map(({ id }) => id));
    if (interestIds.some((id) => !offeredNow.has(id))) throw field('interestIds', 'itemGone');
    const values = {
      shown: body.shown,
      for_anyone: body.forAnyone,
      about: body.about,
      place: body.place,
      link: body.link,
      show_email: body.showEmail,
      interest_ids: interestIds,
      updated_by: by,
    };
    const { id } = await membershipDb(tx)
      .insertInto('membership.directory_entry')
      .values((eb) => ({ tenant_id: tenant(eb), member_id: row.id, ...values, created_by: by }))
      .onConflict((oc) => oc.columns(['tenant_id', 'member_id']).doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({ action: 'membership.directory_entry.changed', entityId: id });
    return memberships(tx, context);
  }

  async function searchMembersDirectory({
    tx,
    context,
    input,
  }: Args<{ body: DirectoryQuery }>): Promise<DirectoryPage> {
    const rules = await bills.rulesNow(tx);
    if (rules.directory === 'off') throw refuse('noDirectory');
    const { rows } = await reach(tx, context);
    const today = await todayFor(tx);
    if (!mayLook(rules, rows, today)) throw refuse('directoryMembers');
    // Being signed in is not belonging: anyone else reads what the public does.
    const page = await membersDirectory(tx, input.body, belongs(rules, rows, today));
    if (page === null) throw deps.refuse(400, membershipRefusals.page);
    return page;
  }

  async function myEvents(tx: Tx, context: MembershipContext): Promise<MyEvents> {
    const today = await todayFor(tx);
    const rules = await readRules(tx);
    const { personId, rows } = await reach(tx, context);
    const every = await events.every(tx);
    const names = await reads.parties(tx, rows);
    const db = membershipDb(tx);
    const booked =
      personId === null
        ? []
        : await db
            .selectFrom('membership.booking')
            .select(['id', 'event_id', 'member_id', 'attendee_id', 'charge_id'])
            .where('person_id', '=', personId)
            .where('status', '=', 'booked')
            .execute();
    const recorded = await deps.events.attendance(
      tx,
      booked.flatMap((place) => place.attendee_id ?? []),
    );
    const logged = new Set(
      booked.length === 0
        ? []
        : (
            await db
              .selectFrom('membership.activity')
              .select('booking_id')
              .where(
                'booking_id',
                'in',
                booked.map((place) => place.id),
              )
              .execute()
          ).map((row) => row.booking_id),
    );
    const chargeIds = booked.flatMap((place) => place.charge_id ?? []);
    const charges = new Map(
      chargeIds.length === 0
        ? []
        : (await money.chargeRows(tx).where('c.id', 'in', chargeIds).execute()).map(
            (row) => [row.id, money.toMyCharge(row, today)] as const,
          ),
    );
    const own = rows.find((row) => row.person_id !== null);
    const standing = rows.filter((row) =>
      inGoodStanding(standingFor(row, today, rules?.grace_days ?? 0)),
    );
    const holders = new Map(
      booked.length === 0
        ? []
        : await reads.labels(
            tx,
            booked.map((place) => place.member_id),
          ),
    );

    const mineAt = (event: FullEvent): MyEvent['mine'] => {
      const place = booked.find((at) => at.event_id === event.row.id);
      if (place === undefined) return null;
      const attendance = recorded.get(place.attendee_id ?? '') ?? null;
      const charge = charges.get(place.charge_id ?? '') ?? null;
      const holder = holders.get(place.member_id);
      const isLogged = logged.has(place.id);
      return {
        bookingId: place.id,
        memberId: place.member_id,
        organisation: holder?.party.kind === 'organisation' ? holder.party.name : null,
        attendance,
        charge,
        canCancel:
          !event.shared.cancelled &&
          event.shared.startsOn > today &&
          (charge === null || charge.paidMinor <= 0),
        logged: isLogged,
        canLog:
          rules?.development === true &&
          own?.status === 'member' &&
          !isLogged &&
          cameAs(attendance ?? undefined),
      };
    };

    const prices = await events.pricesOf(
      tx,
      every.map((event) => event.row.id),
    );
    const toMyEvent = (event: FullEvent): MyEvent => {
      const { row, shared } = event;
      const mine = mineAt(event);
      const bookable = mine === null && canBook(event, today);
      return {
        id: row.id,
        title: shared.title,
        kind: shared.kind,
        startsOn: shared.startsOn,
        endsOn: shared.endsOn,
        startsTime: row.starts_time,
        endsTime: row.ends_time,
        place: shared.place,
        description: shared.description,
        closesOn: row.closes_on,
        cancelled: shared.cancelled,
        over: isOver(event, today),
        placesLeft: placesLeft(event),
        bookAs: bookable
          ? standing.map((member) => ({
              memberId: member.id,
              name: names.get(member.id)?.name ?? null,
              priceMinor: prices.get(row.id)?.get(member.grade_id) ?? Number(row.price_minor),
            }))
          : [],
        mine,
        joiningWords: mine === null || shared.cancelled ? '' : row.joining_words,
      };
    };
    const theirs = new Set(booked.map((place) => place.event_id));
    // Events are for members: someone who has never joined reads none until they do.
    const coming = every.filter(
      (event) =>
        !isOver(event, today) &&
        (theirs.has(event.row.id) ||
          (standing.length > 0 && event.row.open && !event.shared.cancelled)),
    );
    const past = every
      .filter((event) => isOver(event, today) && theirs.has(event.row.id))
      .reverse()
      .slice(0, PAST_EVENTS);
    return {
      currency: rules?.currency ?? (await currencyOf(tx)),
      coming: coming.map(toMyEvent),
      past: past.map(toMyEvent),
    };
  }

  const listMyEvents = ({ tx, context }: Args<unknown>): Promise<MyEvents> => myEvents(tx, context);

  async function bookMyPlace({
    tx,
    context,
    input,
  }: Args<OnEvent & { body: BookMine }>): Promise<MyEvents> {
    const { memberId } = input.body;
    const { personId, rows } = await reach(tx, context);
    if (personId === null || !rows.some((row) => row.id === memberId)) throw deps.notFound();
    const member = await reads.hold(tx, memberId);
    const event = await places.hold(tx, input.params.eventId);
    await places.book(tx, context, event, member, personId, 'portal');
    return myEvents(tx, context);
  }

  async function cancelMyPlace({ tx, context, input }: Args<OnEvent>): Promise<MyEvents> {
    const { eventId } = input.params;
    const personId = await deps.personFor(tx, context.session.userId);
    const { event, bookings } = await places.holdWithMembers(
      tx,
      eventId,
      (place) => place.person_id === personId,
    );
    const [booking] = bookings;
    if (booking === undefined) throw deps.notFound();
    if (event.shared.cancelled || event.shared.startsOn <= (await todayFor(tx))) {
      throw refuse('tooLate');
    }
    if ((await places.giveUp(tx, context, event, booking)) === 'paid') throw refuse('tooLate');
    return myEvents(tx, context);
  }

  async function downloadMyCertificate({ tx, context, input }: Args<OnMember>) {
    return certificate(tx, await one(tx, context, input.params.memberId));
  }

  return {
    handlers: {
      getMyMemberships,
      getJoinState,
      getGradeState,
      applyForMembership,
      withdrawMyMembershipApplication,
      renewMyMembership,
      leaveMyMembership,
      downloadMyCertificate,
      saveMyDirectoryEntry,
      searchMembersDirectory,
      listMyEvents,
      bookMyPlace,
      cancelMyPlace,
    },
    memberships,
  };
}
