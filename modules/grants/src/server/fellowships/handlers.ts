// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One award's fellowship (#119), matched with its contracts in
// apps/api/src/modules.ts. Every write locks the application first, so two
// members' changes run one after the other. The end date moves only with a
// change that keeps it before and after. Stipend instalments go through the
// award's own payment schedule, under its own rules. Audited with ids, keys
// and dates, never a review's note.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';
import { organisationNames, partiesGone, peopleByIds } from '@pixel-scientists/party/server';

import {
  fellowshipMessages,
  fellowshipStanding,
  MAX_PAYMENTS,
  pauseToReturnFrom,
  stipendInstalments,
} from '../../contracts/index.ts';
import type {
  FellowshipChangeInput,
  FellowshipDetail,
  FellowshipInput,
  FellowshipPersonChange,
  FellowshipPersonInput,
  FellowshipReviewOutcome,
  FellowshipReviewsInput,
  FellowshipView,
  OwnFellowship,
  StipendInput,
} from '../../contracts/index.ts';
import { applicantNames, applicantParty } from '../applicants.ts';
import { namesOf } from '../assessment/names.ts';
import { ownGrant } from '../award/grantee.ts';
import { currentAward, isClosed } from '../award/tables.ts';
import type { MessageDependencies } from '../messages/context.ts';
import { startConversation } from '../messages/conversations.ts';
import { sendMessage } from '../messages/send.ts';
import type { financeHandlers } from '../finance/handlers.ts';
import { partUpdatedAt } from '../last-change.ts';
import { submittedApplication } from '../notes/application.ts';
import type { NoteArgs } from '../notes/context.ts';
import type { Args, GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { listFellowships } from './list.ts';
import {
  changesOf,
  fellowshipDb,
  fellowshipsOf,
  isCalledOff,
  reviewsOf,
  supportersOf,
} from './tables.ts';
import type { FellowshipRecord } from './tables.ts';

type Submission = { params: { submissionId: string } };
type OnePerson = { params: { submissionId: string; fellowshipPersonId: string } };
type OneReview = { params: { submissionId: string; fellowshipReviewId: string } };

// The audited fields, by their classified column ids.
const FELLOWSHIP = 'grants.fellowship.id';
const HOST = 'grants.fellowship.host_organisation_id';
const TITLE = 'grants.fellowship.title';
const COHORT = 'grants.fellowship.cohort';
const HOURS = 'grants.fellowship.time_percent';
const STARTS = 'grants.fellowship.starts_on';
const ENDS = 'grants.fellowship.ends_on';
const SUPPORTER = 'grants.fellowship_person.id';
const PERSON = 'grants.fellowship_person.person_id';
const ROLE = 'grants.fellowship_person.role';
const REVIEW = 'grants.fellowship_review.id';
const HELD = 'grants.fellowship_review.held_on';
const OUTCOME = 'grants.fellowship_review.outcome';
const CHANGE = 'grants.fellowship_change.kind';
const REASON = 'grants.fellowship_change.reason';
const EFFECTIVE = 'grants.fellowship_change.effective_on';

interface AwardedApplication {
  readonly id: string;
  readonly fellowId: string;
  /** The person who applied, and so who sees the fellowship in the portal. */
  readonly applicantPersonId: string;
  readonly suggestedHostId: string | null;
  readonly isFellowship: boolean;
  readonly programme: { readonly id: string; readonly title: string };
  readonly round: { readonly id: string; readonly title: string };
}

export function fellowshipHandlers(
  deps: Pick<GrantsDependencies, 'notFound' | 'refuse'> &
    Pick<MessageDependencies, 'notes' | 'queueNotification'> & {
      readonly schedule: ReturnType<typeof financeHandlers>['schedule'];
    },
) {
  const refuse = (field: string, message: string, status: 400 | 409 = 400) =>
    deps.refuse(status, message, [{ field, message }]);

  async function applicationOf(
    tx: Tx,
    submissionId: string,
    lock = false,
  ): Promise<AwardedApplication> {
    if ((await submittedApplication(tx, submissionId, { lock })) === undefined) {
      throw deps.notFound();
    }
    const row = await fellowshipDb(tx)
      .selectFrom('grants.application as a')
      .innerJoin('grants.round as r', 'r.id', 'a.round_id')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select([
        'a.id',
        'a.applicant_person_id',
        'a.organisation_id',
        'a.host_organisation_id',
        'r.id as round_id',
        'r.title as round_title',
        'p.id as programme_id',
        'p.title as programme_title',
        'p.kind',
      ])
      .where('a.id', '=', submissionId)
      .executeTakeFirstOrThrow();
    return {
      id: row.id,
      fellowId: applicantParty(row),
      applicantPersonId: row.applicant_person_id,
      // An organisation that applies for a fellow hosts them unless staff say otherwise.
      suggestedHostId: row.host_organisation_id ?? row.organisation_id,
      isFellowship: row.kind === 'fellowship',
      programme: { id: row.programme_id, title: row.programme_title },
      round: { id: row.round_id, title: row.round_title },
    };
  }

  const standingOf = (
    record: FellowshipRecord,
    changes: Awaited<ReturnType<typeof changesOf>>,
    today: string,
  ) => fellowshipStanding({ startsOn: record.starts_on, endsOn: record.ends_on }, changes, today);

  async function detail(
    tx: Tx,
    record: FellowshipRecord,
    today: string,
  ): Promise<Omit<FellowshipDetail, 'host'>> {
    const [changes, reviews, supporters] = await Promise.all([
      changesOf(tx, [record.id]),
      reviewsOf(tx, [record.id]),
      supportersOf(tx, [record.id]),
    ]);
    const [people, members] = await Promise.all([
      peopleByIds(
        tx,
        supporters.map((row) => row.person_id),
      ),
      namesOf(tx, [
        ...changes.map((row) => row.created_by),
        ...reviews.flatMap((row) => (row.recorded_by === null ? [] : [row.recorded_by])),
      ]),
    ]);
    const member = (id: string) => ({ membershipId: id, name: members.get(id) ?? null });
    const standing = standingOf(record, changes, today);
    const listed = reviews.map((row) => ({
      id: row.id,
      title: row.title,
      dueOn: row.due_on,
      // Nobody is chased for a review while the fellow is away, or once it is called off.
      overdue:
        row.held_on === null &&
        row.due_on < today &&
        standing !== 'paused' &&
        !isCalledOff(row, changes),
      calledOff: isCalledOff(row, changes),
      held:
        row.held_on === null || row.outcome === null || row.recorded_by === null
          ? null
          : {
              on: row.held_on,
              outcome: row.outcome,
              note: row.note,
              recordedBy: member(row.recorded_by),
            },
    }));
    return {
      id: record.id,
      title: record.title,
      startsOn: record.starts_on,
      firstEndsOn: record.first_ends_on,
      endsOn: record.ends_on,
      timePercent: record.time_percent,
      cohort: record.cohort,
      standing,
      people: supporters.map((row) => ({
        id: row.id,
        person: {
          id: row.person_id,
          name: people.get(row.person_id)?.name ?? '',
          current: people.get(row.person_id)?.current ?? false,
        },
        role: row.role,
        startsOn: row.starts_on,
        endsOn: row.ends_on,
        updatedAt: row.updated_at.toISOString(),
      })),
      reviews: [
        ...listed.filter((review) => review.held === null),
        ...listed
          .filter((review) => review.held !== null)
          .sort((a, b) => (b.held?.on ?? '').localeCompare(a.held?.on ?? '')),
      ],
      changes: changes
        .map((row) => ({
          id: row.id,
          kind: row.kind,
          reason: row.reason,
          effectiveOn: row.effectiveOn,
          expectedBackOn: row.expectedBackOn,
          endsOnBefore: row.endsOnBefore,
          endsOnAfter: row.endsOnAfter,
          recordedBy: member(row.created_by),
          recordedAt: row.created_at.toISOString(),
        }))
        .reverse(),
    };
  }

  async function view(tx: Tx, application: AwardedApplication): Promise<FellowshipView> {
    const today = await funderToday(tx);
    const [record] = await fellowshipsOf(tx, [application.id]);
    const parties = [
      application.fellowId,
      ...(application.suggestedHostId === null ? [] : [application.suggestedHostId]),
      ...(record?.host_organisation_id ? [record.host_organisation_id] : []),
    ];
    const [names, gone, schedule, fellowship] = await Promise.all([
      applicantNames(tx, parties),
      partiesGone(tx, parties),
      deps.schedule.readPayments(tx, application.id),
      record === undefined ? null : detail(tx, record, today),
    ]);
    const party = (id: string | null) =>
      id === null ? null : { id, name: names.get(id) ?? '', current: !gone.has(id) };
    return {
      submission: {
        id: application.id,
        fellow: {
          id: application.fellowId,
          name: names.get(application.fellowId) ?? '',
          current: !gone.has(application.fellowId),
        },
        programme: application.programme,
        round: application.round,
      },
      applies: application.isFellowship,
      suggestedHost: party(application.suggestedHostId),
      stipend: {
        currency: schedule.currency,
        awardMinor: schedule.awardMinor,
        scheduledMinor: schedule.totals.scheduledMinor,
        paidMinor: schedule.totals.paidMinor,
        afterEndMinor:
          fellowship === null
            ? 0
            : schedule.payments
                .filter((payment) => payment.paidOn === null && payment.dueOn > fellowship.endsOn)
                .reduce((total, payment) => total + payment.amountMinor, 0),
        changes: schedule.changes,
      },
      fellowship:
        fellowship === null || record === undefined
          ? null
          : { ...fellowship, host: party(record.host_organisation_id) },
      updatedAt: await partUpdatedAt(tx, 'fellowship', application.id),
    };
  }

  /** The application locked for a change, which must be an open award in a fellowship programme. */
  async function openAward(tx: Tx, submissionId: string): Promise<AwardedApplication> {
    const application = await applicationOf(tx, submissionId, true);
    if (!application.isFellowship) throw deps.refuse(409, fellowshipMessages.notFellowship);
    if ((await currentAward(tx, application.id)).awardMinor === null) {
      throw deps.refuse(409, fellowshipMessages.notAwarded);
    }
    if (await isClosed(tx, application.id)) throw deps.refuse(409, fellowshipMessages.closed);
    return application;
  }

  async function openFellowship(tx: Tx, submissionId: string) {
    const application = await openAward(tx, submissionId);
    const [record] = await fellowshipsOf(tx, [application.id]);
    if (record === undefined) throw deps.refuse(409, fellowshipMessages.notSetUp);
    return { application, record };
  }

  async function getFellowship({ tx, input }: Args<Submission>): Promise<FellowshipView> {
    return view(tx, await applicationOf(tx, input.params.submissionId));
  }

  async function setFellowship({
    tx,
    context,
    input,
  }: Args<Submission & { body: FellowshipInput }>): Promise<FellowshipView> {
    const application = await openAward(tx, input.params.submissionId);
    const {
      title = '',
      hostOrganisationId = null,
      startsOn,
      endsOn,
      timePercent = 100,
    } = input.body;
    const cohort = input.body.cohort || startsOn.slice(0, 4);
    const [before] = await fellowshipsOf(tx, [application.id]);
    if (hostOrganisationId !== null && hostOrganisationId !== before?.host_organisation_id) {
      const [known, gone] = await Promise.all([
        organisationNames(tx, [hostOrganisationId]),
        partiesGone(tx, [hostOrganisationId]),
      ]);
      if (!known.has(hostOrganisationId) || gone.has(hostOrganisationId)) {
        throw refuse('body.hostOrganisationId', fellowshipMessages.unknownHost);
      }
    }
    const values = {
      title,
      host_organisation_id: hostOrganisationId,
      time_percent: timePercent,
      cohort,
      updated_by: context.membership.id,
    };
    let fellowshipId = before?.id;
    if (before === undefined) {
      const added = await fellowshipDb(tx)
        .insertInto('grants.fellowship')
        .values((eb) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          application_id: application.id,
          ...values,
          starts_on: startsOn,
          first_ends_on: endsOn,
          ends_on: endsOn,
          created_by: context.membership.id,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      fellowshipId = added.id;
    } else {
      const moved = startsOn !== before.starts_on || endsOn !== before.ends_on;
      if (moved && (await changesOf(tx, [before.id])).length > 0) {
        throw deps.refuse(409, fellowshipMessages.datesFixed);
      }
      await fellowshipDb(tx)
        .updateTable('grants.fellowship')
        .set(
          moved
            ? { ...values, starts_on: startsOn, first_ends_on: endsOn, ends_on: endsOn }
            : values,
        )
        .where('id', '=', before.id)
        .execute();
    }
    await context.audit.record({
      action: 'grants.application.fellowship_set',
      entityId: application.id,
      changes: {
        [FELLOWSHIP]: { before: before?.id ?? null, after: fellowshipId ?? null },
        [HOST]: { before: before?.host_organisation_id ?? null, after: hostOrganisationId },
        [TITLE]: { before: before?.title ?? null, after: title },
        [COHORT]: { before: before?.cohort ?? null, after: cohort },
        [HOURS]: { before: before?.time_percent ?? null, after: timePercent },
        [STARTS]: { before: before?.starts_on ?? null, after: startsOn },
        [ENDS]: { before: before?.ends_on ?? null, after: endsOn },
      },
    });
    return view(tx, application);
  }

  async function addFellowshipPerson({
    tx,
    context,
    input,
  }: Args<Submission & { body: FellowshipPersonInput }>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const { personId, role, startsOn = record.starts_on } = input.body;
    if (personId === application.fellowId) {
      throw refuse('body.personId', fellowshipMessages.personIsFellow);
    }
    if ((await peopleByIds(tx, [personId])).get(personId)?.current !== true) {
      throw refuse('body.personId', fellowshipMessages.unknownPerson);
    }
    const twice = (await supportersOf(tx, [record.id])).some(
      (row) => row.person_id === personId && row.role === role && row.ends_on === null,
    );
    if (twice) throw refuse('body.personId', fellowshipMessages.personTwice, 409);
    const added = await fellowshipDb(tx)
      .insertInto('grants.fellowship_person')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        fellowship_id: record.id,
        person_id: personId,
        role,
        starts_on: startsOn,
        ends_on: null,
        created_by: context.membership.id,
        updated_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.fellowship_person_added',
      entityId: application.id,
      changes: {
        [SUPPORTER]: { after: added.id },
        [PERSON]: { after: personId },
        [ROLE]: { after: role },
      },
    });
    return view(tx, application);
  }

  async function supporterOn(tx: Tx, fellowshipId: string, id: string) {
    const row = (await supportersOf(tx, [fellowshipId])).find((each) => each.id === id);
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function changeFellowshipPerson({
    tx,
    context,
    input,
  }: Args<OnePerson & { body: FellowshipPersonChange }>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const before = await supporterOn(tx, record.id, input.params.fellowshipPersonId);
    const { role, startsOn, endsOn } = input.body;
    if (endsOn !== null && endsOn < startsOn) {
      throw refuse('body.endsOn', fellowshipMessages.stopsAfterStarts);
    }
    await fellowshipDb(tx)
      .updateTable('grants.fellowship_person')
      .set({ role, starts_on: startsOn, ends_on: endsOn, updated_by: context.membership.id })
      .where('id', '=', before.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.fellowship_person_changed',
      entityId: application.id,
      changes: {
        [SUPPORTER]: { before: before.id, after: before.id },
        [ROLE]: { before: before.role, after: role },
        'grants.fellowship_person.starts_on': { before: before.starts_on, after: startsOn },
        'grants.fellowship_person.ends_on': { before: before.ends_on, after: endsOn },
      },
    });
    return view(tx, application);
  }

  async function removeFellowshipPerson({
    tx,
    context,
    input,
  }: Args<OnePerson>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const before = await supporterOn(tx, record.id, input.params.fellowshipPersonId);
    await fellowshipDb(tx)
      .deleteFrom('grants.fellowship_person')
      .where('id', '=', before.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.fellowship_person_removed',
      entityId: application.id,
      changes: {
        [SUPPORTER]: { before: before.id },
        [PERSON]: { before: before.person_id },
        [ROLE]: { before: before.role },
      },
    });
    return view(tx, application);
  }

  async function planFellowshipReviews({
    tx,
    context,
    input,
  }: Args<Submission & { body: FellowshipReviewsInput }>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const { reviews } = input.body;
    const early = reviews.findIndex((review) => review.dueOn < record.starts_on);
    if (early !== -1) {
      throw refuse(`body.reviews.${String(early)}.dueOn`, fellowshipMessages.outsideDates);
    }
    await fellowshipDb(tx)
      .insertInto('grants.fellowship_review')
      .values((eb) =>
        reviews.map((review) => ({
          tenant_id: eb.fn<string>('app.current_tenant_id', []),
          fellowship_id: record.id,
          title: review.title,
          due_on: review.dueOn,
          created_by: context.membership.id,
        })),
      )
      .execute();
    await context.audit.record({
      action: 'grants.application.fellowship_reviews_planned',
      entityId: application.id,
      changes: {
        'grants.fellowship_review.due_on': { after: reviews.map((review) => review.dueOn) },
      },
    });
    return view(tx, application);
  }

  async function reviewOn(tx: Tx, fellowshipId: string, id: string) {
    const row = (await reviewsOf(tx, [fellowshipId])).find((each) => each.id === id);
    if (row === undefined) throw deps.notFound();
    if (row.held_on !== null) throw deps.refuse(409, fellowshipMessages.reviewHeld);
    return row;
  }

  async function recordFellowshipReview({
    tx,
    context,
    input,
  }: Args<OneReview & { body: FellowshipReviewOutcome }>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const review = await reviewOn(tx, record.id, input.params.fellowshipReviewId);
    const { heldOn, outcome, note = '' } = input.body;
    if (heldOn > (await funderToday(tx))) {
      throw refuse('body.heldOn', fellowshipMessages.heldInFuture);
    }
    if (heldOn < record.starts_on) throw refuse('body.heldOn', fellowshipMessages.outsideDates);
    await fellowshipDb(tx)
      .updateTable('grants.fellowship_review')
      .set((eb) => ({
        held_on: heldOn,
        outcome,
        note,
        recorded_by: context.membership.id,
        recorded_at: eb.fn<Date>('now', []),
      }))
      .where('id', '=', review.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.fellowship_review_recorded',
      entityId: application.id,
      changes: {
        [REVIEW]: { before: review.id, after: review.id },
        [HELD]: { before: null, after: heldOn },
        [OUTCOME]: { before: null, after: outcome },
      },
    });
    return view(tx, application);
  }

  async function removeFellowshipReview({
    tx,
    context,
    input,
  }: Args<OneReview>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const review = await reviewOn(tx, record.id, input.params.fellowshipReviewId);
    await fellowshipDb(tx)
      .deleteFrom('grants.fellowship_review')
      .where('id', '=', review.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.fellowship_review_removed',
      entityId: application.id,
      changes: { [REVIEW]: { before: review.id } },
    });
    return view(tx, application);
  }

  async function changeFellowship({
    tx,
    context,
    input,
  }: NoteArgs<Submission & { body: FellowshipChangeInput }>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const today = await funderToday(tx);
    const changes = await changesOf(tx, [record.id]);
    const last = changes.at(-1);
    if (last?.kind === 'early_end') throw deps.refuse(409, fellowshipMessages.alreadyEnded);
    const pause = pauseToReturnFrom(changes);
    /** The first day of the latest pause or return that has begun. */
    const began = changes
      .filter(
        ({ kind, effectiveOn: from }) => (kind === 'pause' || kind === 'return') && from <= today,
      )
      .reduce((latest, { effectiveOn: from }) => (from > latest ? from : latest), '');
    const { body } = input;
    let effectiveOn = today;
    let endsOn = record.ends_on;
    let expectedBackOn: string | null = null;
    switch (body.kind) {
      case 'extension':
        if (body.endsOn <= record.ends_on) {
          throw refuse('body.endsOn', fellowshipMessages.extendLater);
        }
        endsOn = body.endsOn;
        break;
      case 'pause':
        if (pause !== undefined) throw deps.refuse(409, fellowshipMessages.alreadyPaused);
        if (body.effectiveOn < record.starts_on || body.effectiveOn > record.ends_on) {
          throw refuse('body.effectiveOn', fellowshipMessages.outsideDates);
        }
        if (last?.kind === 'return' && body.effectiveOn < last.effectiveOn) {
          throw refuse('body.effectiveOn', fellowshipMessages.beforeLastChange);
        }
        ({ effectiveOn } = body);
        expectedBackOn = body.expectedBackOn ?? null;
        if (expectedBackOn !== null && expectedBackOn <= effectiveOn) {
          throw refuse('body.expectedBackOn', fellowshipMessages.backLater);
        }
        break;
      case 'return':
        if (pause === undefined) throw deps.refuse(409, fellowshipMessages.notPaused);
        if (body.effectiveOn <= pause.effectiveOn) {
          throw refuse('body.effectiveOn', fellowshipMessages.returnLater);
        }
        if (body.endsOn < record.ends_on || body.endsOn < body.effectiveOn) {
          throw refuse('body.endsOn', fellowshipMessages.extendLater);
        }
        ({ effectiveOn, endsOn } = body);
        break;
      case 'early_end':
        if (body.endsOn >= record.ends_on || body.endsOn < record.starts_on) {
          throw refuse('body.endsOn', fellowshipMessages.endEarlier);
        }
        // A pause or return that has begun happened, so the end cannot come before it. A
        // pause still to come never will, and is called off with the rest.
        if (body.endsOn < began) throw refuse('body.endsOn', fellowshipMessages.beforeLastChange);
        endsOn = body.endsOn;
        effectiveOn = body.endsOn;
        break;
    }
    await fellowshipDb(tx)
      .insertInto('grants.fellowship_change')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        fellowship_id: record.id,
        position: (last?.position ?? 0) + 1,
        kind: body.kind,
        reason: body.reason,
        effective_on: effectiveOn,
        expected_back_on: expectedBackOn,
        ends_on_before: record.ends_on,
        ends_on_after: endsOn,
        created_by: context.membership.id,
      }))
      .execute();
    await fellowshipDb(tx)
      .updateTable('grants.fellowship')
      .set({ ends_on: endsOn, updated_by: context.membership.id })
      .where('id', '=', record.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.fellowship_changed',
      entityId: application.id,
      changes: {
        [CHANGE]: { after: body.kind },
        [REASON]: { after: body.reason },
        [EFFECTIVE]: { after: effectiveOn },
        [ENDS]: { before: record.ends_on, after: endsOn },
      },
    });
    await tellFellow(tx, context, application, record.id);
    return view(tx, application);
  }

  /**
   * Tells the fellow of the change just recorded, by email and in the portal, as a grantee hears
   * of any change to a grant. Only the person who applied is told, never their colleagues, and
   * the reason stays with staff. An award nobody has been told of yet says nothing.
   */
  async function tellFellow(
    tx: Tx,
    context: NoteArgs<object>['context'],
    application: AwardedApplication,
    fellowshipId: string,
  ): Promise<void> {
    if (!(await currentAward(tx, application.id)).released) return;
    const changes = await changesOf(tx, [fellowshipId]);
    const change = changes.at(-1);
    if (change === undefined) return;
    const country = await funderFormats(tx);
    const day = (date: string) => formatDay(date, undefined, country);
    const ends = `Your fellowship now ends on ${day(change.endsOnAfter)}.`;
    const was = `It was due to end on ${day(change.endsOnBefore)}.`;
    const calledOff = (await reviewsOf(tx, [fellowshipId])).some((review) =>
      isCalledOff(review, changes),
    );
    const told = {
      extension: { subject: 'Your fellowship has been extended', says: [ends, was] },
      pause: {
        subject: 'Your fellowship is paused',
        says: [
          `Your fellowship is paused from ${day(change.effectiveOn)}.`,
          ...(change.expectedBackOn === null
            ? []
            : [`We expect you back on ${day(change.expectedBackOn)}.`]),
        ],
      },
      return: {
        subject: 'Your fellowship is no longer paused',
        says: [`Your fellowship is no longer paused from ${day(change.effectiveOn)}.`, ends],
      },
      early_end: {
        subject: 'Your fellowship is ending early',
        says: [
          ends,
          was,
          ...(calledOff ? ['The reviews planned for after that day are called off.'] : []),
        ],
      },
    }[change.kind];
    const conversationId = await startConversation(tx, deps.notes, {
      applicationId: application.id,
      subject: told.subject,
      audiencePersonId: application.applicantPersonId,
    });
    await sendMessage(tx, deps, context, {
      applicationId: application.id,
      conversationId,
      side: 'staff',
      body: `${told.says.join(' ')} You can see your dates and reviews on your grant in the portal. If you did not expect this, reply to this message.`,
      authorId: context.membership.id,
    });
  }

  /** Adds the instalments after those already scheduled; the schedule audits its own change. */
  async function layOutStipend({
    tx,
    context,
    input,
  }: Args<Submission & { body: StipendInput }>): Promise<FellowshipView> {
    const { application, record } = await openFellowship(tx, input.params.submissionId);
    const { totalMinor, firstOn, everyMonths } = input.body;
    const schedule = await deps.schedule.readPayments(tx, application.id);
    if (schedule.changes !== 'directly') {
      throw deps.refuse(409, fellowshipMessages.stipendAgreed);
    }
    if (totalMinor > (schedule.totals.unscheduledMinor ?? 0)) {
      throw refuse('body.totalMinor', fellowshipMessages.stipendLeft);
    }
    if (firstOn < record.starts_on || firstOn > record.ends_on) {
      throw refuse('body.firstOn', fellowshipMessages.outsideDates);
    }
    const instalments = stipendInstalments(totalMinor, firstOn, record.ends_on, everyMonths);
    if (instalments.length === 0) {
      throw refuse('body.totalMinor', fellowshipMessages.stipendTooSmall);
    }
    if (schedule.payments.length + instalments.length > MAX_PAYMENTS) {
      throw refuse('body.everyMonths', fellowshipMessages.stipendTooMany);
    }
    await deps.schedule.writeSchedule(
      tx,
      context,
      application.id,
      [
        ...schedule.payments,
        ...instalments.map((instalment) => ({
          ...instalment,
          basis: 'liability' as const,
          condition: '',
          paidOn: null,
        })),
      ],
      schedule.awardMinor,
    );
    return view(tx, application);
  }

  async function getOwnFellowship({
    tx,
    context,
    input,
  }: NoteArgs<{ params: { applicationId: string } }>): Promise<{
    fellowship: OwnFellowship | null;
  }> {
    const grant = await ownGrant(tx, context.session.userId, input.params.applicationId);
    if (grant === null) {
      throw deps.notFound();
    }
    const [record] = await fellowshipsOf(tx, [grant.id]);
    if (record === undefined) return { fellowship: null };
    const today = await funderToday(tx);
    const own = await detail(tx, record, today);
    const names = await organisationNames(
      tx,
      record.host_organisation_id === null ? [] : [record.host_organisation_id],
    );
    const [newest] = own.changes;
    const latest = own.changes.find(
      (change) => change.kind === 'pause' || change.kind === 'return',
    );
    return {
      fellowship: {
        title: own.title,
        host: names.get(record.host_organisation_id ?? '') ?? null,
        startsOn: own.startsOn,
        endsOn: own.endsOn,
        firstEndsOn: own.firstEndsOn,
        timePercent: own.timePercent,
        cohort: own.cohort,
        standing: own.standing,
        expectedBackOn:
          own.standing === 'paused' && latest?.kind === 'pause' ? latest.expectedBackOn : null,
        people: own.people
          .filter((row) => row.person.name !== '' && (row.endsOn === null || row.endsOn >= today))
          .map((row) => ({ name: row.person.name, role: row.role })),
        reviews: own.reviews.map((review) => ({
          title: review.title,
          dueOn: review.dueOn,
          heldOn: review.held?.on ?? null,
          outcome: review.held?.outcome ?? null,
          calledOff: review.calledOff,
        })),
        latestChange:
          newest === undefined
            ? null
            : {
                kind: newest.kind,
                effectiveOn: newest.effectiveOn,
                expectedBackOn: newest.expectedBackOn,
                endsOnBefore: newest.endsOnBefore,
                endsOnAfter: newest.endsOnAfter,
              },
      },
    };
  }

  return {
    listFellowships,
    getFellowship,
    setFellowship,
    addFellowshipPerson,
    changeFellowshipPerson,
    removeFellowshipPerson,
    planFellowshipReviews,
    recordFellowshipReview,
    removeFellowshipReview,
    changeFellowship,
    layOutStipend,
    getOwnFellowship,
  };
}
