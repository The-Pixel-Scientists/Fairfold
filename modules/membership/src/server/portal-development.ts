// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A member's own professional development, on the portal: their plan for the
// year, what they did, the evidence they keep, and sending it when they are
// picked for a review. It is always the caller's own membership, never one
// they look after. A year is theirs to change for two years after it, unless
// it is with the organisation for a review.

import {
  fileRefusalMessages,
  fileTypes,
  MAX_FILE_BYTES,
  type FileView,
} from '@pixel-scientists/domain/files';
import { addMonths } from '@pixel-scientists/domain/platform';

import type {
  ActivityInput,
  DevelopmentYearQuery,
  GoalInput,
  MyDevelopment,
  MyMemberships,
  PlanInput,
} from '../contracts/index.ts';
import { MAX_EVIDENCE } from '../contracts/index.ts';
import { billing } from './billing.ts';
import {
  helpers,
  membershipDb,
  tenant,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { evidenceOf, planFor, reviewsOf, yearFor, type Year } from './development-reads.ts';
import { cameAs } from './event-reads.ts';
import { ownMemberships } from './own.ts';
import { portalHandlers } from './portal.ts';
import { memberReads, type MemberRow } from './rows.ts';
import { activityChanges, evidenceChange } from './sent-back.ts';
import { inUse, readLists, type RulesRow } from './settings.ts';
import { developmentYear, developmentYearFrom, yearOf } from './terms.ts';

/** The most years a member reads back. */
const MAX_YEARS = 20;

type OnGoal = { params: { goalId: string } };
type OnActivity<P = object> = { params: { activityId: string } & P };

export function portalDevelopmentHandlers(deps: MembershipDependencies) {
  const { refuse, field, now, today: todayFor } = helpers(deps);
  const { personal } = ownMemberships(deps);
  const { memberships } = portalHandlers(deps);
  const reads = memberReads(deps);
  const bills = billing(deps);

  interface Mine {
    readonly row: MemberRow;
    readonly rules: RulesRow;
    readonly today: string;
  }

  /** The caller's own record, or the refusal where the organisation keeps none. */
  async function mine(tx: Tx, context: MembershipContext): Promise<Mine> {
    const rules = await bills.rulesNow(tx);
    if (!rules.development) throw refuse('noDevelopment');
    const row = await personal(tx, context);
    if (row === null || row.joined_on === null) throw deps.notFound();
    return { row, rules, today: await todayFor(tx) };
  }

  /** Why a year cannot be changed, or null where it can. */
  async function shut({ row, rules, today }: Mine, tx: Tx, year: Year) {
    const thisYear = developmentYear(today, rules.development_month);
    if (year.startsOn > thisYear.startsOn || year.startsOn < addMonths(thisYear.startsOn, -24)) {
      return 'outsideYear';
    }
    if (row.status !== 'member') return 'notMember';
    const review = (await reviewsOf(tx, row.id)).find(
      (one) => one.starts_on === year.startsOn && one.status !== 'excused',
    );
    if (review === undefined) return null;
    if (review.status === 'sent') return 'underReview';
    return review.status === 'met' || review.status === 'not_met' ? 'yearClosed' : null;
  }

  /** A caller's record held for a change to one year, or the reason it cannot be changed. */
  async function change(
    tx: Tx,
    context: MembershipContext,
    yearIn: (own: Mine) => Year,
  ): Promise<Mine & { year: Year }> {
    const own = await mine(tx, context);
    // Held, so sending a record for review cannot pass a change to it.
    await reads.hold(tx, own.row.id);
    const year = yearIn(own);
    const why = await shut(own, tx, year);
    if (why !== null) throw refuse(why);
    return { ...own, year };
  }

  const yearAsked =
    (asked: number | undefined) =>
    ({ rules, today }: Mine): Year =>
      asked === undefined
        ? developmentYear(today, rules.development_month)
        : developmentYearFrom(asked, rules.development_month);

  const yearHolding =
    (day: string) =>
    ({ rules }: Mine): Year =>
      developmentYear(day, rules.development_month);

  async function toMine(tx: Tx, own: Mine, year: Year): Promise<MyDevelopment> {
    const { row, rules, today } = own;
    const yearNow = yearOf(developmentYear(today, rules.development_month).startsOn);
    const earliest = await membershipDb(tx)
      .selectFrom('membership.activity')
      .select((eb) => eb.cast<string | null>(eb.fn.min('done_on'), 'text').as('day'))
      .where('member_id', '=', row.id)
      .executeTakeFirst();
    const from = [row.joined_on ?? today, earliest?.day ?? today].sort()[0] ?? today;
    const first = Math.min(
      yearOf(developmentYear(from, rules.development_month).startsOn),
      yearOf(year.startsOn),
      yearNow,
    );
    return {
      year: await yearFor(tx, row, year, rules),
      years: Array.from(
        { length: Math.min(yearNow - first + 1, MAX_YEARS) },
        (_, at) => yearNow - at,
      ),
      yearNow,
      kinds: inUse(await readLists(tx), 'activity_kind'),
      today,
      open: (await shut(own, tx, year)) === null,
    };
  }

  async function getMyDevelopment({
    tx,
    context,
    input,
  }: Args<{ query: DevelopmentYearQuery }>): Promise<MyDevelopment> {
    const own = await mine(tx, context);
    return toMine(tx, own, yearAsked(input.query.year)(own));
  }

  /** The plan for a year, made when a member first writes in it. */
  async function ensurePlan(
    tx: Tx,
    context: MembershipContext,
    memberId: string,
    year: Year,
  ): Promise<string> {
    const plan = await planFor(tx, memberId, year);
    if (plan !== undefined) return plan.id;
    const by = context.membership.id;
    const { id } = await membershipDb(tx)
      .insertInto('membership.plan')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: memberId,
        starts_on: year.startsOn,
        ends_on: year.endsOn,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  async function saveMyPlan({
    tx,
    context,
    input,
  }: Args<{ query: DevelopmentYearQuery; body: PlanInput }>): Promise<MyDevelopment> {
    const own = await change(tx, context, yearAsked(input.query.year));
    const planId = await ensurePlan(tx, context, own.row.id, own.year);
    await membershipDb(tx)
      .updateTable('membership.plan')
      .set({
        aims: input.body.aims,
        looking_back: input.body.lookingBack,
        updated_by: context.membership.id,
      })
      .where('id', '=', planId)
      .execute();
    await context.audit.record({ action: 'membership.plan.changed', entityId: planId });
    return toMine(tx, own, own.year);
  }

  function checkGoal({ doneOn }: GoalInput, today: string): void {
    if (doneOn !== null && doneOn > today) throw field('doneOn', 'paidAhead');
  }

  async function addMyGoal({
    tx,
    context,
    input,
  }: Args<{ query: DevelopmentYearQuery; body: GoalInput }>): Promise<MyDevelopment> {
    const { body } = input;
    const db = membershipDb(tx);
    const by = context.membership.id;
    const own = await change(tx, context, yearAsked(input.query.year));
    checkGoal(body, own.today);
    const planId = await ensurePlan(tx, context, own.row.id, own.year);
    const { id } = await db
      .insertInto('membership.goal')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: own.row.id,
        plan_id: planId,
        words: body.words,
        how: body.how,
        due_on: body.dueOn,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    if (body.doneOn !== null || body.cameOfIt !== '') {
      await db
        .updateTable('membership.goal')
        .set({ done_on: body.doneOn, came_of_it: body.cameOfIt })
        .where('id', '=', id)
        .execute();
    }
    await context.audit.record({ action: 'membership.goal.added', entityId: id });
    return toMine(tx, own, own.year);
  }

  /** The year one of the caller's own goals belongs to. */
  async function goalYear(tx: Tx, context: MembershipContext, goalId: string): Promise<Year> {
    const { row } = await mine(tx, context);
    const goal = await membershipDb(tx)
      .selectFrom('membership.goal as g')
      .innerJoin('membership.plan as p', 'p.id', 'g.plan_id')
      .select((eb) => [
        eb.cast<string>('p.starts_on', 'text').as('startsOn'),
        eb.cast<string>('p.ends_on', 'text').as('endsOn'),
      ])
      .where('g.id', '=', goalId)
      .where('g.member_id', '=', row.id)
      .executeTakeFirst();
    if (goal === undefined) throw deps.notFound();
    return goal;
  }

  async function saveMyGoal({
    tx,
    context,
    input,
  }: Args<OnGoal & { body: GoalInput }>): Promise<MyDevelopment> {
    const { goalId } = input.params;
    const { body } = input;
    const year = await goalYear(tx, context, goalId);
    const own = await change(tx, context, () => year);
    checkGoal(body, own.today);
    await membershipDb(tx)
      .updateTable('membership.goal')
      .set({
        words: body.words,
        how: body.how,
        due_on: body.dueOn,
        done_on: body.doneOn,
        came_of_it: body.cameOfIt,
        updated_by: context.membership.id,
      })
      .where('id', '=', goalId)
      .execute();
    await context.audit.record({ action: 'membership.goal.changed', entityId: goalId });
    return toMine(tx, own, year);
  }

  async function removeMyGoal({ tx, context, input }: Args<OnGoal>): Promise<MyDevelopment> {
    const { goalId } = input.params;
    const year = await goalYear(tx, context, goalId);
    const own = await change(tx, context, () => year);
    await context.audit.record({ action: 'membership.goal.removed', entityId: goalId });
    await membershipDb(tx).deleteFrom('membership.goal').where('id', '=', goalId).execute();
    return toMine(tx, own, year);
  }

  /** Checks an activity's day, kind and goal, for a caller who may change that year. */
  async function checkActivity(
    tx: Tx,
    own: Mine,
    year: Year,
    body: ActivityInput,
    kindId?: string,
  ) {
    if (body.doneOn > own.today) throw field('doneOn', 'outsideYear');
    const kinds = inUse(await readLists(tx), 'activity_kind');
    // An activity keeps a kind the organisation has since stopped using.
    if (body.kindId !== kindId && !kinds.some((kind) => kind.id === body.kindId)) {
      throw field('kindId', 'itemGone');
    }
    if (body.goalId === null) return;
    const goal = await membershipDb(tx)
      .selectFrom('membership.goal as g')
      .innerJoin('membership.plan as p', 'p.id', 'g.plan_id')
      .select('g.id')
      .where('g.id', '=', body.goalId)
      .where('g.member_id', '=', own.row.id)
      .where('p.starts_on', '=', year.startsOn)
      .executeTakeFirst();
    if (goal === undefined) throw field('goalId', 'goalGone');
  }

  const activityValues = (body: ActivityInput) => ({
    done_on: body.doneOn,
    kind_id: body.kindId,
    title: body.title,
    amount: body.amount,
    learned: body.learned,
    goal_id: body.goalId,
  });

  /** The figures of an activity, with its kind by name, for the audit log. */
  async function figuresOf(
    tx: Tx,
    { kindId, doneOn, amount }: Pick<ActivityInput, 'kindId' | 'doneOn' | 'amount'>,
  ) {
    const kind = (await readLists(tx)).find(({ id }) => id === kindId)?.name ?? null;
    return { kind, doneOn, amount };
  }

  /** Checks an activity comes from an event the caller was at, and has not logged. */
  async function checkBooking(tx: Tx, own: Mine, bookingId: string): Promise<void> {
    const db = membershipDb(tx);
    const booking = await db
      .selectFrom('membership.booking')
      .select('attendee_id')
      .where('id', '=', bookingId)
      .where('person_id', '=', own.row.person_id)
      .where('status', '=', 'booked')
      .executeTakeFirst();
    if (booking === undefined) throw deps.notFound();
    const attendeeId = booking.attendee_id ?? '';
    const came =
      attendeeId !== '' && cameAs((await deps.events.attendance(tx, [attendeeId])).get(attendeeId));
    if (!came) throw deps.notFound();
    const before = await db
      .selectFrom('membership.activity')
      .select('id')
      .where('booking_id', '=', bookingId)
      .executeTakeFirst();
    if (before !== undefined) throw refuse('loggedAlready');
  }

  async function logMyActivity({
    tx,
    context,
    input,
  }: Args<{ body: ActivityInput }>): Promise<MyDevelopment> {
    const { body } = input;
    const by = context.membership.id;
    const own = await change(tx, context, yearHolding(body.doneOn));
    await checkActivity(tx, own, own.year, body);
    if (body.bookingId !== null) await checkBooking(tx, own, body.bookingId);
    const { id } = await membershipDb(tx)
      .insertInto('membership.activity')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: own.row.id,
        ...activityValues(body),
        booking_id: body.bookingId,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'membership.activity.logged',
      entityId: id,
      changes: activityChanges(null, await figuresOf(tx, body)),
    });
    return toMine(tx, own, own.year);
  }

  /** One of the caller's own activities, held for a change to its year. */
  async function holdActivity(tx: Tx, context: MembershipContext, activityId: string) {
    const { row } = await mine(tx, context);
    const activity = await membershipDb(tx)
      .selectFrom('membership.activity')
      .select((eb) => ['id', 'kind_id', 'amount', eb.cast<string>('done_on', 'text').as('done_on')])
      .where('id', '=', activityId)
      .where('member_id', '=', row.id)
      .executeTakeFirst();
    if (activity === undefined) throw deps.notFound();
    const own = await change(tx, context, yearHolding(activity.done_on));
    const was = await figuresOf(tx, {
      kindId: activity.kind_id,
      doneOn: activity.done_on,
      amount: Number(activity.amount),
    });
    return { ...own, activity, was };
  }

  async function saveMyActivity({
    tx,
    context,
    input,
  }: Args<OnActivity & { body: ActivityInput }>): Promise<MyDevelopment> {
    const { activityId } = input.params;
    const { body } = input;
    const { activity, was } = await holdActivity(tx, context, activityId);
    // It may move to another year, which has to be open too.
    const own = await change(tx, context, yearHolding(body.doneOn));
    await checkActivity(tx, own, own.year, body, activity.kind_id);
    await membershipDb(tx)
      .updateTable('membership.activity')
      .set({ ...activityValues(body), updated_by: context.membership.id })
      .where('id', '=', activityId)
      .execute();
    await context.audit.record({
      action: 'membership.activity.changed',
      entityId: activityId,
      changes: activityChanges(was, await figuresOf(tx, body)),
    });
    return toMine(tx, own, own.year);
  }

  async function removeMyActivity({
    tx,
    context,
    input,
  }: Args<OnActivity>): Promise<MyDevelopment> {
    const { activityId } = input.params;
    const own = await holdActivity(tx, context, activityId);
    const db = membershipDb(tx);
    await context.audit.record({
      action: 'membership.activity.removed',
      entityId: activityId,
      changes: {
        'membership.activity.member_id': { before: own.row.id },
        ...activityChanges(own.was, null),
      },
    });
    await db.deleteFrom('membership.evidence').where('activity_id', '=', activityId).execute();
    await db.deleteFrom('membership.activity').where('id', '=', activityId).execute();
    return toMine(tx, own, own.year);
  }

  /** The day of the activity, where there is room for another file with it. */
  async function checkRoom(
    tx: Tx,
    context: MembershipContext,
    activityId: string,
  ): Promise<string> {
    const { activity } = await holdActivity(tx, context, activityId);
    const files = (await evidenceOf(tx, [activityId])).get(activityId) ?? [];
    if (files.length >= MAX_EVIDENCE) throw refuse('evidenceFull');
    return activity.done_on;
  }

  async function addMyEvidence({
    tx,
    context,
    input,
  }: Args<OnActivity & { body: { name: string; bytes: Uint8Array } }>): Promise<FileView> {
    const { activityId } = input.params;
    const { name, bytes } = input.body;
    const doneOn = await checkRoom(tx, context, activityId);
    const result = await context.files.store({
      name,
      bytes,
      allowedTypes: fileTypes,
      maxBytes: MAX_FILE_BYTES,
    });
    if ('refusal' in result) {
      // Answered after the commit, so the refused file's row and audit event are kept.
      const message = fileRefusalMessages[result.refusal];
      context.afterCommit(() =>
        Promise.reject(deps.refuse(400, message, [{ field: 'body', message }])),
      );
      return undefined as never;
    }
    const { id } = await membershipDb(tx)
      .insertInto('membership.evidence')
      .values((eb) => ({
        tenant_id: tenant(eb),
        member_id: eb
          .selectFrom('membership.activity')
          .select('member_id')
          .where('id', '=', activityId),
        activity_id: activityId,
        file_id: result.file.id,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'membership.evidence.added',
      entityId: id,
      changes: evidenceChange(doneOn, true),
    });
    return result.file;
  }

  /** The caller's own evidence, by the file, or the answer a missing record gets. */
  async function ownEvidence(
    tx: Tx,
    context: MembershipContext,
    { activityId, fileId }: { activityId: string; fileId: string },
  ): Promise<string> {
    const { row } = await mine(tx, context);
    const evidence = await membershipDb(tx)
      .selectFrom('membership.evidence')
      .select('id')
      .where('activity_id', '=', activityId)
      .where('file_id', '=', fileId)
      .where('member_id', '=', row.id)
      .executeTakeFirst();
    if (evidence === undefined) throw deps.notFound();
    return evidence.id;
  }

  /** One file with an activity already there, for a request sent again. */
  async function evidenceAgain(
    tx: Tx,
    context: MembershipContext,
    { activityId, fileId }: { activityId: string; fileId: string },
  ): Promise<FileView> {
    await ownEvidence(tx, context, { activityId, fileId });
    const file = (await evidenceOf(tx, [activityId]))
      .get(activityId)
      ?.find(({ id }) => id === fileId);
    if (file === undefined) throw deps.notFound();
    return file;
  }

  async function getMyEvidence({ tx, context, input }: Args<OnActivity<{ fileId: string }>>) {
    await ownEvidence(tx, context, input.params);
    return context.files.send(input.params.fileId, { audit: false });
  }

  async function removeMyEvidence({
    tx,
    context,
    input,
  }: Args<OnActivity<{ fileId: string }>>): Promise<undefined> {
    const id = await ownEvidence(tx, context, input.params);
    const { activity } = await holdActivity(tx, context, input.params.activityId);
    await context.audit.record({
      action: 'membership.evidence.removed',
      entityId: id,
      changes: evidenceChange(activity.done_on, false),
    });
    await membershipDb(tx).deleteFrom('membership.evidence').where('id', '=', id).execute();
    return undefined;
  }

  async function sendMyReview({
    tx,
    context,
    input,
  }: Args<{ params: { reviewId: string } }>): Promise<MyMemberships> {
    const { row } = await mine(tx, context);
    await reads.hold(tx, row.id);
    const review = (await reviewsOf(tx, row.id)).find(({ id }) => id === input.params.reviewId);
    if (review === undefined) throw deps.notFound();
    if (review.closed_at !== null) throw refuse('reviewClosed');
    if (review.status !== 'asked' && review.status !== 'returned') throw refuse('sent');
    await membershipDb(tx)
      .updateTable('membership.review_member')
      .set({ status: 'sent', sent_at: now(), updated_by: context.membership.id })
      .where('id', '=', review.review_member_id)
      .execute();
    await context.audit.record({
      action: 'membership.review_member.sent',
      entityId: review.review_member_id,
      changes: {
        'membership.review_member.status': { before: review.status, after: 'sent' },
      },
    });
    return memberships(tx, context);
  }

  return {
    handlers: {
      getMyDevelopment,
      saveMyPlan,
      addMyGoal,
      saveMyGoal,
      removeMyGoal,
      logMyActivity,
      saveMyActivity,
      removeMyActivity,
      addMyEvidence,
      getMyEvidence,
      removeMyEvidence,
      sendMyReview,
    },
    evidenceAgain,
  };
}
