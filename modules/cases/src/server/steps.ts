// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Where a case has got to (ADR 0081): deciding a referral, waiting, opening,
// closing against the outcomes of an Impact framework, reopening, and moving
// to another service. A person takes each step. Each writes the event that
// the figures are counted from, on the day it happened, which is never
// before the last one.

import { funderToday } from '@pixel-scientists/db';

import {
  caseRefusals,
  nextStates,
  type Case,
  type CaseCloseInput,
  type CaseDetailsInput,
  type CaseMoveInput,
  type CaseState,
  type CaseTransferInput,
  type CopyDecisionInput,
} from '../contracts/index.ts';
import type { accessHandlers, LockedCase } from './access.ts';
import {
  addDays,
  casesDb,
  changesOf,
  tenantId,
  type Args,
  type CaseContext,
  type CaseDependencies,
  type OfCase,
  type Tx,
} from './context.ts';
import type { readHandlers } from './read.ts';
import { offered, readLists, readService } from './settings.ts';

export function stepHandlers<Context extends CaseContext>(
  deps: CaseDependencies<Context>,
  read: ReturnType<typeof readHandlers<Context>>,
  access: ReturnType<typeof accessHandlers<Context>>,
) {
  const { notFound, refuse } = deps;

  /** Refuses a day in the future, or before the last step the case took. */
  async function checkDay(tx: Tx, caseId: string, day: string): Promise<void> {
    const field = 'body.on';
    if (day > (await funderToday(tx))) {
      throw refuse(400, caseRefusals.tooLate, [{ field, message: caseRefusals.tooLate }]);
    }
    const last = await casesDb(tx)
      .selectFrom('cases.case_event')
      .select((eb) => eb.cast<string | null>(eb.fn.max('happened_on'), 'text').as('on'))
      .where('case_id', '=', caseId)
      .where('kind', 'in', ['state', 'service'])
      .executeTakeFirst();
    if (last?.on !== null && last?.on !== undefined && day < last.on) {
      throw refuse(400, caseRefusals.tooEarly, [{ field, message: caseRefusals.tooEarly }]);
    }
  }

  const stepEvent = (
    tx: Tx,
    context: Context,
    of: LockedCase,
    to: { readonly state: CaseState; readonly serviceId?: string; readonly on: string },
  ) =>
    casesDb(tx)
      .insertInto('cases.case_event')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: of.id,
        kind: to.serviceId === undefined ? 'state' : 'service',
        from_state: of.state,
        to_state: to.state,
        service_id: to.serviceId ?? of.service_id,
        happened_on: to.on,
        created_by: context.membership.id,
      }))
      .execute();

  async function updateCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: CaseDetailsInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { body } = input;
    const row = await access.changing(tx, caseId);
    const { lists } = await readLists(tx);
    if (
      !offered(lists, 'priorities', body.priority, row.priority) ||
      !offered(lists, 'sources', body.source, row.referral_source)
    ) {
      throw refuse(409, caseRefusals.listGone);
    }
    const values: Record<string, string | null> = {
      priority: body.priority,
      referral_source: body.source,
      referral_reason: body.reason,
      referrer: body.referrer,
      referrer_contact: body.referrerContact,
      review_on: body.reviewOn,
    };
    if (
      body.referrerOrganisationId !== undefined &&
      body.referrerOrganisationId !== row.referrer_organisation_id
    ) {
      values['referrer_organisation_id'] = await access.linked(
        tx,
        context,
        'organisations',
        body.referrerOrganisationId,
      );
    }
    const changes = changesOf('cases.case', { ...row, review_on: row.review }, values);
    if (Object.keys(changes).length > 0) {
      await casesDb(tx)
        .updateTable('cases.case')
        .set({ ...values, updated_by: context.membership.id })
        .where('id', '=', caseId)
        .execute();
      await context.audit.record({ action: 'cases.case.updated', entityId: caseId, changes });
    }
    return read.readCase(tx, context, caseId);
  }

  /** Keeps how a case had ended, as it is opened again: the next closing writes over it. */
  async function keepClosing(tx: Tx, row: LockedCase): Promise<void> {
    const db = casesDb(tx);
    const outcomes = await db
      .selectFrom('cases.outcome')
      .select(['outcome_id as outcomeId', 'name', 'result', 'note'])
      .where('case_id', '=', row.id)
      .orderBy('created_at')
      .orderBy('id')
      .execute();
    await db
      .insertInto('cases.earlier_closing')
      .values((eb) => ({
        tenant_id: tenantId(eb),
        case_id: row.id,
        closed_on: row.closed ?? '',
        reason: row.end_reason,
        summary: row.end_summary,
        outcomes: JSON.stringify(outcomes),
      }))
      .execute();
  }

  async function moveCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: CaseMoveInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { to, on, reason } = input.body;
    const row = await access.changing(tx, caseId);
    if (!nextStates[row.state as CaseState].includes(to)) {
      throw refuse(409, caseRefusals.cannotMove);
    }
    await checkDay(tx, caseId, on);
    const { lists } = await readLists(tx);
    if (to === 'declined' && (reason === null || !offered(lists, 'declineReasons', reason))) {
      throw refuse(400, caseRefusals.reasonNeeded, [
        { field: 'body.reason', message: caseRefusals.reasonNeeded },
      ]);
    }
    const values: Record<string, string | null> = {
      state: to,
      closed_on: to === 'declined' ? on : null,
      end_reason: to === 'declined' ? reason : null,
    };
    if (to === 'waiting') values['opened_on'] = null;
    if (to === 'open') {
      const assigned = await casesDb(tx)
        .selectFrom('cases.case_access')
        .select('id')
        .where('case_id', '=', caseId)
        .where('kind', '=', 'assigned')
        .executeTakeFirst();
      if (assigned === undefined) throw refuse(409, caseRefusals.needsPerson);
      const service = await readService(tx, row.service_id);
      if (service === undefined) throw notFound();
      // A start that was undone is no start: the wait is counted to the one that stood.
      values['opened_on'] = row.state === 'closed' ? (row.opened ?? on) : on;
      // Reopened: what was due then is long past.
      if (row.review === null || row.state === 'closed') {
        values['review_on'] = addDays(on, service.review_days);
      }
    }
    if (row.state === 'closed') await keepClosing(tx, row);
    await casesDb(tx)
      .updateTable('cases.case')
      .set({ ...values, updated_by: context.membership.id })
      .where('id', '=', caseId)
      .execute();
    await stepEvent(tx, context, row, { state: to, on });
    await context.audit.record({
      action: 'cases.case.moved',
      entityId: caseId,
      changes: changesOf(
        'cases.case',
        { ...row, closed_on: row.closed, opened_on: row.opened, review_on: row.review },
        values,
      ),
    });
    return read.readCase(tx, context, caseId);
  }

  async function closeCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: CaseCloseInput }>): Promise<Case> {
    const { caseId } = input.params;
    const { on, reason, summary, outcomes } = input.body;
    const row = await access.changing(tx, caseId);
    if (row.state !== 'open') throw refuse(409, caseRefusals.cannotMove);
    await checkDay(tx, caseId, on);
    const { lists } = await readLists(tx);
    if (!offered(lists, 'endReasons', reason)) throw refuse(409, caseRefusals.listGone);
    const service = await readService(tx, row.service_id);
    if (service === undefined) throw notFound();
    const framework =
      service.framework_id === null
        ? undefined
        : (await deps.frameworks(tx)).find(({ id, inUse }) => inUse && id === service.framework_id);
    const asked = framework?.outcomes ?? [];
    const given = new Map(outcomes.map((outcome) => [outcome.outcomeId, outcome]));
    if (
      given.size !== outcomes.length ||
      !outcomes.every(({ outcomeId }) => asked.some(({ id }) => id === outcomeId))
    ) {
      throw refuse(409, caseRefusals.outcomeGone);
    }
    if (given.size !== asked.length) throw refuse(400, caseRefusals.allOutcomes);

    const by = context.membership.id;
    const db = casesDb(tx);
    const values = { state: 'closed', closed_on: on, end_reason: reason, end_summary: summary };
    // What was recorded when it closed before was kept as it was opened again, and is replaced here.
    await db.deleteFrom('cases.outcome').where('case_id', '=', caseId).execute();
    if (framework !== undefined && asked.length > 0) {
      await db
        .insertInto('cases.outcome')
        .values((eb) =>
          asked.map(({ id, name }) => ({
            tenant_id: tenantId(eb),
            case_id: caseId,
            framework_id: framework.id,
            outcome_id: id,
            name: name.slice(0, 200).trim(),
            result: given.get(id)?.result ?? 'not_reached',
            note: given.get(id)?.note ?? '',
            updated_by: by,
          })),
        )
        .execute();
    }
    await db
      .updateTable('cases.case')
      .set({ ...values, updated_by: by })
      .where('id', '=', caseId)
      .execute();
    await stepEvent(tx, context, row, { state: 'closed', on });
    await context.audit.record({
      action: 'cases.case.closed',
      entityId: caseId,
      changes: {
        ...changesOf('cases.case', { ...row, closed_on: row.closed }, values),
        ...(asked.length === 0 ? {} : { 'cases.outcome.result': {} }),
      },
    });
    return read.readCase(tx, context, caseId);
  }

  async function transferCase({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase; body: CaseTransferInput }>): Promise<Case> {
    const { caseId } = input.params;
    const row = await access.changing(tx, caseId);
    if (row.state === 'closed' || row.state === 'declined') {
      throw refuse(409, caseRefusals.notOpen);
    }
    if (input.body.serviceId === row.service_id) return read.readCase(tx, context, caseId);
    const service = await access.usable(tx, input.body.serviceId);
    const team = await access.intakeTeam(tx, service);
    const today = await funderToday(tx);
    await casesDb(tx)
      .updateTable('cases.case')
      .set({ service_id: service.id, updated_by: context.membership.id })
      .where('id', '=', caseId)
      .execute();
    await stepEvent(tx, context, row, {
      state: row.state as CaseState,
      serviceId: service.id,
      on: today,
    });
    await context.audit.record({
      action: 'cases.case.transferred',
      entityId: caseId,
      changes: { 'cases.case.service_id': { before: row.service_id, after: service.id } },
    });
    const moved = { ...row, service_id: service.id };
    if (team !== null && !(await isOn(tx, caseId, team))) {
      await access.putOn(tx, context, moved, 'named', { membershipId: null, teamId: team });
    }
    if (!row.restricted && service.opens_to === 'people_on_it') {
      await access.keepCallerOn(tx, context, moved);
      await access.setRestricted(tx, context, caseId, true, null);
    }
    return read.readCase(tx, context, caseId);
  }

  /** Whether a team is on it already, as named or with it in their caseload. */
  const isOn = async (tx: Tx, caseId: string, teamId: string) =>
    (await casesDb(tx)
      .selectFrom('cases.case_access')
      .select('id')
      .where('case_id', '=', caseId)
      .where('team_id', '=', teamId)
      .executeTakeFirst()) !== undefined;

  async function eraseCaseClient({
    tx,
    context,
    input,
  }: Args<Context, { params: OfCase }>): Promise<Case> {
    const { caseId } = input.params;
    const row = await access.changing(tx, caseId);
    const { erased } = await casesDb(tx)
      .selectNoFrom((eb) =>
        eb
          .fn<{ waiting?: true; held?: true } | null>('cases.erase', [
            eb.val('client'),
            eb.cast(eb.val(row.client_id), 'uuid'),
            eb.cast(eb.val(context.requestId), 'uuid'),
          ])
          .as('erased'),
      )
      .executeTakeFirstOrThrow();
    if (erased === null) throw refuse(409, caseRefusals.notAllYours);
    if (erased.held === true) throw refuse(409, caseRefusals.onHold);
    if (erased.waiting === true) throw refuse(409, caseRefusals.copyWaiting);
    return read.readCase(tx, context, caseId);
  }

  async function decideCaseCopy({
    tx,
    context,
    input,
  }: Args<
    Context,
    { params: OfCase & { requestId: string }; body: CopyDecisionInput }
  >): Promise<Case> {
    const { caseId, requestId } = input.params;
    const { release, exemption } = input.body;
    await access.changing(tx, caseId);
    const db = casesDb(tx);
    const asked = await db
      .selectFrom('cases.copy_request')
      .select('state')
      .where('id', '=', requestId)
      .where('case_id', '=', caseId)
      .executeTakeFirst();
    if (asked === undefined) throw notFound();
    if (asked.state !== 'waiting') throw refuse(409, caseRefusals.copyDecided);
    await db
      .updateTable('cases.copy_request')
      .set((eb) => ({
        state: release ? 'released' : 'withheld',
        exemption,
        decided_at: eb.fn<Date>('now', []),
        decided_by: context.membership.id,
      }))
      .where('id', '=', requestId)
      .execute();
    await context.audit.record({
      action: release ? 'cases.case.copy_released' : 'cases.case.copy_withheld',
      entityId: caseId,
      changes: exemption === null ? {} : { 'cases.copy_request.exemption': { after: exemption } },
    });
    return read.readCase(tx, context, caseId);
  }

  return { updateCase, moveCase, closeCase, transferCase, eraseCaseClient, decideCaseCopy };
}
