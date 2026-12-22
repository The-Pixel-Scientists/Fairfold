// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Applications to join or to change grade. A person reads each and decides.
// Where the organisation has two people agree, one member of staff asks and
// another decides, which the approval engine holds. Accepting someone gives
// them a number, asks for what the grade costs and starts their term.

import type {
  Application,
  ApplicationInput,
  ApplicationPage,
  ApplicationQuery,
  ApplicationStatus,
  DecideApplication,
} from '../contracts/index.ts';
import { APPLICATION_STEP, APPLICATION_WORKFLOW } from '../contracts/index.ts';
import { billing, chargeWords, firstCosts, recipientsOf } from './billing.ts';
import {
  constraintOf,
  helpers,
  iso,
  membershipDb,
  PAGE,
  paged,
  pastMoment,
  tenant,
  type Args,
  type MembershipContext,
  type MembershipDependencies,
  type Tx,
} from './context.ts';
import { applicationReads, OPEN, type ApplicationRow } from './application-rows.ts';
import { memberHandlers } from './members.ts';
import { memberReads, memberRows, partyIdOf, type MemberRow } from './rows.ts';
import { gradesById, suits, type GradeRow } from './settings.ts';

export interface OnApplication {
  readonly params: { applicationId: string };
}

export function applicationHandlers(deps: MembershipDependencies) {
  const { refuse, field, place, now, today: todayFor } = helpers(deps);
  const { applicationRows, summaries } = applicationReads(deps);
  const reads = memberReads(deps);
  const bills = billing(deps);
  const members = memberHandlers(deps);

  async function hold(tx: Tx, applicationId: string): Promise<ApplicationRow> {
    const row = await applicationRows(tx)
      .where('a.id', '=', applicationId)
      .forUpdate('a')
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  async function memberOf(tx: Tx, memberId: string): Promise<MemberRow> {
    const row = await memberRows(tx).where('m.id', '=', memberId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    return row;
  }

  /** What accepting an application would ask the member for, as they would read it. */
  async function wouldOwe(
    tx: Tx,
    row: ApplicationRow,
    member: MemberRow,
    grade: GradeRow | undefined,
  ): Promise<Application['wouldOwe']> {
    if (!OPEN.includes(row.status) || row.kind === 'change' || grade === undefined) return [];
    const rules = await bills.rulesNow(tx);
    const costs = firstCosts(grade, rules, await todayFor(tx), member.joined_on === null);
    return [
      { words: chargeWords.joining(grade.name), amountMinor: costs.joining },
      { words: chargeWords.subscription(grade.name), amountMinor: costs.subscription },
    ].filter((cost) => cost.amountMinor > 0);
  }

  async function toApplication(
    tx: Tx,
    context: MembershipContext,
    applicationId: string,
  ): Promise<Application> {
    const row = await applicationRows(tx).where('a.id', '=', applicationId).executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    const [summary] = await summaries(tx, [row]);
    if (summary === undefined) throw deps.notFound();
    const member = await memberOf(tx, row.member_id);
    const grade = (await gradesById(tx)).get(row.grade_id);
    const rules = await bills.rulesNow(tx);
    const request =
      row.approval_request_id === null || row.status !== 'asked'
        ? undefined
        : await membershipDb(tx)
            .selectFrom('app.approval_request')
            .select('requested_by')
            .where('id', '=', row.approval_request_id)
            .executeTakeFirst();
    const staff = await deps.memberNames(
      tx,
      [row.decided_by, request?.requested_by].filter((id) => id !== null && id !== undefined),
    );
    const [writesTo] = await recipientsOf(tx, member, deps.isContact);
    return {
      ...summary,
      message: row.message,
      answers:
        row.response_id === null
          ? null
          : ((await deps.forms.response(tx, row.response_id)) as Application['answers']),
      criteria: grade?.criteria ?? '',
      decisionWords: row.decision_words,
      decidedBy: row.decided_by === null ? null : (staff.get(row.decided_by) ?? null),
      needsApproval: rules.needs_approval,
      askedBy: request === undefined ? null : (staff.get(request.requested_by) ?? null),
      askedByMe: request?.requested_by === context.membership.id,
      wouldOwe: await wouldOwe(tx, row, member, grade),
      currency: rules.currency,
      writesTo:
        !rules.emails_members || writesTo === undefined ? null : await deps.emailOf(tx, writesTo),
    };
  }

  async function searchMembershipApplications({
    tx,
    input,
  }: Args<{ body: ApplicationQuery }>): Promise<ApplicationPage> {
    const { words, status, grade, cursor } = input.body;
    const after = place(cursor);
    // What is still to decide reads longest waiting first, and everything else newest first.
    const order = status === 'open' || status === 'waiting' ? 'oldest' : 'newest';
    let query = applicationRows(tx);
    if (words !== undefined && words !== '') {
      const matching = await deps.partiesMatching(tx, words);
      if (matching.length === 0) return { items: [], total: 0, nextCursor: null };
      query = query.where('a.member_id', 'in', (eb) =>
        eb
          .selectFrom('membership.member as m')
          .select('m.id')
          .where((or) =>
            or.or([
              or('m.person_id', 'in', [...matching]),
              or('m.organisation_id', 'in', [...matching]),
            ]),
          ),
      );
    }
    if (status !== undefined) {
      query = query.where('a.status', 'in', status === 'open' ? [...OPEN] : [status]);
    }
    if (grade !== undefined) query = query.where('a.grade_id', '=', grade);
    const { total } = await query
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow();
    const rows = await (
      after === null
        ? query
        : query.where((eb) => pastMoment(eb, 'a.created_at', 'a.id', after, order))
    )
      .orderBy(
        (eb) => eb.fn('date_trunc', [eb.val('milliseconds'), 'a.created_at']),
        order === 'oldest' ? 'asc' : 'desc',
      )
      .orderBy('a.id')
      .limit(PAGE + 1)
      .execute();
    const { items, nextCursor } = paged(rows, (row) => ({ at: iso(row.created_at), id: row.id }));
    return { items: await summaries(tx, items), total: Number(total), nextCursor };
  }

  /**
   * Files an application against someone's member row, made when they have
   * none. Someone who is a member asks to change grade; anyone else asks to
   * join, and someone who lapsed or left keeps their number and their past.
   */
  async function add(
    tx: Tx,
    context: MembershipContext,
    input: {
      readonly kind: 'person' | 'organisation';
      readonly partyId: string;
      readonly grade: GradeRow;
      readonly source: 'portal' | 'staff';
      readonly message: string;
      readonly responseId: string | null;
    },
  ): Promise<{ readonly id: string; readonly memberId: string }> {
    const db = membershipDb(tx);
    const by = context.membership.id;
    let member = await members.heldFor(tx, input.kind, input.partyId);
    if (member === null) {
      const made = await db
        .insertInto('membership.member')
        .values((eb) => ({
          tenant_id: tenant(eb),
          [input.kind === 'person' ? 'person_id' : 'organisation_id']: input.partyId,
          grade_id: input.grade.id,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      await context.audit.record({ action: 'membership.member.added', entityId: made.id });
      member = await memberOf(tx, made.id);
    } else if (member.status === 'refused') {
      await db
        .updateTable('membership.member')
        .set({ status: 'applying', grade_id: input.grade.id, updated_by: by })
        .where('id', '=', member.id)
        .execute();
    }
    const changing = member.status === 'member';
    if (changing && member.grade_id === input.grade.id) throw field('gradeId', 'sameGrade');
    try {
      const { id } = await db
        .insertInto('membership.application')
        .values((eb) => ({
          tenant_id: tenant(eb),
          member_id: member.id,
          kind: changing ? 'change' : 'join',
          grade_id: input.grade.id,
          from_grade_id: changing ? member.grade_id : null,
          source: input.source,
          message: input.message,
          response_id: input.responseId,
          created_by: by,
          updated_by: by,
        }))
        .returning('id')
        .executeTakeFirstOrThrow();
      return { id, memberId: member.id };
    } catch (error) {
      if (constraintOf(error) === 'application_one_open') throw refuse('alreadyApplied');
      throw error;
    }
  }

  async function addMembershipApplication({
    tx,
    context,
    input,
  }: Args<{ body: ApplicationInput }>): Promise<Application> {
    const { body } = input;
    await bills.rulesNow(tx);
    const grade = await members.gradeFor(tx, body.gradeId, body.kind);
    await members.checkParty(tx, body);
    const { id, memberId } = await add(tx, context, {
      kind: body.kind,
      partyId: body.partyId,
      grade,
      source: 'staff',
      message: body.message,
      responseId: null,
    });
    if (body.kind === 'organisation' && body.contactIds.length > 0) {
      await members.writeContacts(tx, context, memberId, body.contactIds);
    }
    await context.audit.record({ action: 'membership.application.added', entityId: id });
    return toApplication(tx, context, id);
  }

  async function getMembershipApplication({
    tx,
    context,
    input,
  }: Args<OnApplication>): Promise<Application> {
    const application = await toApplication(tx, context, input.params.applicationId);
    await context.audit.read({
      action: 'membership.member.read',
      entityId: application.member.id,
    });
    return application;
  }

  async function setStatus(
    tx: Tx,
    context: MembershipContext,
    row: ApplicationRow,
    status: ApplicationStatus,
    more: { readonly approval_request_id?: string; readonly decision_words?: string } = {},
  ): Promise<void> {
    const decided = !OPEN.includes(status);
    await membershipDb(tx)
      .updateTable('membership.application')
      .set({
        ...more,
        status,
        decided_at: decided ? now() : null,
        decided_by: status === 'accepted' || status === 'refused' ? context.membership.id : null,
        updated_by: context.membership.id,
      })
      .where('id', '=', row.id)
      .execute();
    const actions = {
      waiting: 'membership.application.taken_back',
      asked: 'membership.application.asked',
      accepted: 'membership.application.accepted',
      refused: 'membership.application.refused',
      withdrawn: 'membership.application.withdrawn',
    } as const;
    await context.audit.record({
      action: actions[status],
      entityId: row.id,
      changes: { 'membership.application.status': { before: row.status, after: status } },
    });
  }

  async function askMembershipApproval({
    tx,
    context,
    input,
  }: Args<OnApplication>): Promise<Application> {
    const row = await hold(tx, input.params.applicationId);
    if (!(await bills.rulesNow(tx)).needs_approval) throw refuse('noApproval');
    if (row.status === 'asked') throw refuse('asked');
    if (row.status !== 'waiting') throw refuse('decided');
    const requestId = await context.workflow.request({
      definitionKey: APPLICATION_WORKFLOW,
      stepId: APPLICATION_STEP,
    });
    await setStatus(tx, context, row, 'asked', { approval_request_id: requestId });
    return toApplication(tx, context, row.id);
  }

  async function takeBackMembershipApproval({
    tx,
    context,
    input,
  }: Args<OnApplication>): Promise<Application> {
    const row = await hold(tx, input.params.applicationId);
    if (row.status !== 'asked' || row.approval_request_id === null) throw refuse('decided');
    await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
    await setStatus(tx, context, row, 'waiting');
    return toApplication(tx, context, row.id);
  }

  async function accept(
    tx: Tx,
    context: MembershipContext,
    row: ApplicationRow,
    member: MemberRow,
  ): Promise<void> {
    const rules = await bills.rulesNow(tx);
    const grade = (await gradesById(tx)).get(row.grade_id);
    if (grade === undefined || !suits(grade.who, partyIdOf(member).kind)) throw refuse('gradeWho');
    if (row.kind === 'change' && member.status === 'member') {
      if (member.grade_id !== grade.id) await members.changeGrade(tx, context, member, grade);
      return;
    }
    // Someone added as a member while their application waited is one already.
    if (member.status !== 'member') await bills.admit(tx, context, member, grade, rules);
  }

  async function decideMembershipApplication({
    tx,
    context,
    input,
  }: Args<OnApplication & { body: DecideApplication }>): Promise<Application> {
    const { outcome, words } = input.body;
    const row = await hold(tx, input.params.applicationId);
    if (!OPEN.includes(row.status)) throw refuse('decided');
    const member = await reads.hold(tx, row.member_id);
    // Nobody decides for themselves, or for an organisation whose membership they look after.
    const self = await deps.personFor(tx, context.session.userId);
    if (self !== null && (member.person_id === self || (await looksAfter(tx, member.id, self)))) {
      throw refuse('ownApplication');
    }
    let accepted = outcome === 'accept';
    if (row.status === 'asked' && row.approval_request_id !== null) {
      const decided = await context.workflow.decide(
        row.approval_request_id,
        accepted ? { outcome: 'approve' } : { outcome: 'reject', reasonCode: 'other' },
      );
      // An organisation may ask for more than one approval, and waits for them all.
      if (decided.status === 'pending') return toApplication(tx, context, row.id);
      accepted = decided.status === 'approved';
    } else if ((await bills.rulesNow(tx)).needs_approval) {
      throw refuse('askFirst');
    }
    if (accepted) await accept(tx, context, row, member);
    else if (member.status === 'applying') {
      await membershipDb(tx)
        .updateTable('membership.member')
        .set({ status: 'refused', updated_by: context.membership.id })
        .where('id', '=', member.id)
        .execute();
    }
    await setStatus(tx, context, row, accepted ? 'accepted' : 'refused', {
      decision_words: words,
    });
    await bills.tell(tx, context, member, 'application');
    return toApplication(tx, context, row.id);
  }

  async function looksAfter(tx: Tx, memberId: string, personId: string): Promise<boolean> {
    const row = await membershipDb(tx)
      .selectFrom('membership.contact')
      .select('id')
      .where('member_id', '=', memberId)
      .where('person_id', '=', personId)
      .executeTakeFirst();
    return row !== undefined;
  }

  /** Withdraws the open application on a member row, and says whether there was one. */
  async function withdraw(tx: Tx, context: MembershipContext, member: MemberRow): Promise<boolean> {
    const row = await applicationRows(tx)
      .where('a.member_id', '=', member.id)
      .where('a.status', 'in', [...OPEN])
      .forUpdate('a')
      .executeTakeFirst();
    if (row === undefined) return false;
    if (row.approval_request_id !== null && row.status === 'asked') {
      await context.workflow.withdraw(row.approval_request_id, 'changes_needed');
    }
    await setStatus(tx, context, row, 'withdrawn');
    if (member.status === 'applying') {
      await membershipDb(tx)
        .updateTable('membership.member')
        .set({ status: 'refused', updated_by: context.membership.id })
        .where('id', '=', member.id)
        .execute();
    }
    return true;
  }

  return {
    handlers: {
      searchMembershipApplications,
      addMembershipApplication,
      getMembershipApplication,
      askMembershipApproval,
      takeBackMembershipApproval,
      decideMembershipApplication,
    },
    add,
    withdraw,
  };
}
