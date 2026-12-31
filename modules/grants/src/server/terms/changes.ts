// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The two changes of date an agreed grant can have (ADR 0098), for any
// handler that starts one: new start and end dates, which somebody else
// approves, and a later or earlier due date for a report, which applies at
// once. Each takes the id of an application its caller has locked and whose
// award is open, and answers the id of what it wrote. Neither tells the
// grantee: that is the caller's to do.

import { funderFormats, funderToday } from '@pixel-scientists/db';
import { formatDay } from '@pixel-scientists/domain/platform';

import {
  awardMessages,
  LAST_GRANT_DAY,
  newDatesInputSchema,
  reportDueDateInputSchema,
  termsMessages,
  VARIATION_STEP,
  VARIATION_WORKFLOW,
  variationRequestMessages,
  type NewDatesInput,
  type ReportDueDateInput,
} from '../../contracts/index.ts';
import type { AwardContext } from '../award/handlers.ts';
import { awardDb, currentAward, isClosed } from '../award/tables.ts';
import { applicationCurrency } from '../currency.ts';
import type { GrantsContext, GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import { coversOf, selectReports } from '../reports/rows.ts';
import { reportDb } from '../reports/tables.ts';
import { grantDates } from './dates.ts';
import { termsDb } from './tables.ts';

/**
 * Refuses a report due before its grant starts (#727): it would be overdue
 * the day it was scheduled and chased at once. The start is the agreed one
 * or the day the grant did start, whichever is earlier; a grant with
 * neither takes any day.
 */
export async function refuseDueBeforeStart(
  deps: Pick<GrantsDependencies, 'refuse'>,
  tx: Tx,
  applicationId: string,
  dueOn: string,
): Promise<void> {
  const { startsOn, startedOn } = await grantDates(tx, applicationId);
  const [first] = [startsOn, startedOn].filter((day) => day !== null).sort();
  if (first === undefined || dueOn >= first) return;
  const day = formatDay(first, undefined, await funderFormats(tx));
  const message = `A report cannot be due before the grant starts, on ${day}. Enter that day or a later one.`;
  throw deps.refuse(409, message, [{ field: 'body.dueOn', message }]);
}

/** Refuses a grant's new or changed day too far off to be meant (#1078). */
export function refuseFarOff(
  deps: Pick<GrantsDependencies, 'refuse'>,
  days: Readonly<Record<string, string | null>>,
  now: Readonly<Record<string, unknown>>,
): void {
  const far = Object.keys(days).filter(
    (field) => (days[field] ?? '') > LAST_GRANT_DAY && days[field] !== now[field],
  );
  if (far.length === 0) return;
  throw deps.refuse(
    400,
    termsMessages.farOff,
    far.map((field) => ({ field, message: termsMessages.farOff })),
  );
}

/** Refuses an ask for more time that would not give the grant any (#1078). */
export async function refuseNoMoreTime(
  deps: Pick<GrantsDependencies, 'refuse'>,
  tx: Tx,
  applicationId: string,
  endOn: string,
): Promise<void> {
  const now = await grantDates(tx, applicationId);
  refuseFarOff(deps, { proposedEndOn: endOn }, {});
  const refuse = (message: string) =>
    deps.refuse(400, message, [{ field: 'proposedEndOn', message }]);
  const formats = await funderFormats(tx);
  if (now.endsOn !== null) {
    if (endOn > now.endsOn) return;
    throw refuse(
      `The grant finishes on ${formatDay(now.endsOn, undefined, formats)} already. Enter a later date.`,
    );
  }
  if (now.startsOn !== null && endOn <= now.startsOn) {
    throw refuse(
      `The grant starts on ${formatDay(now.startsOn, undefined, formats)}. Enter a later date.`,
    );
  }
  if (endOn < (await funderToday(tx))) throw refuse(variationRequestMessages.endPassed);
}

/** Marks an award's variations whose request was rejected or withdrawn elsewhere as settled. */
export async function settleStale(tx: Tx, context: AwardContext, applicationId: string) {
  const waiting = await awardDb(tx)
    .selectFrom('grants.variation as v')
    .innerJoin('app.approval_request as r', 'r.id', 'v.approval_request_id')
    .select(['v.id'])
    .where('v.application_id', '=', applicationId)
    .where('v.status', '=', 'requested')
    .where('r.status', 'in', ['rejected', 'withdrawn'])
    .execute();
  for (const row of waiting) {
    await awardDb(tx)
      .updateTable('grants.variation')
      .set({ status: 'cancelled', settled_by: context.membership.id })
      .where('id', '=', row.id)
      .execute();
  }
}

/** Whether a variation of the award's money, or one of its dates, waits. */
export async function variationWaits(
  tx: Tx,
  applicationId: string,
  of: 'money' | 'dates',
): Promise<boolean> {
  const row = await awardDb(tx)
    .selectFrom('grants.variation')
    .select('id')
    .where('application_id', '=', applicationId)
    .where('status', '=', 'requested')
    .where('kind', of === 'dates' ? '=' : '<>', 'dates')
    .executeTakeFirst();
  return row !== undefined;
}

export function dateChanges(deps: Pick<GrantsDependencies, 'notFound' | 'refuse'>) {
  /** Asks for new dates: a variation of the kind `dates`, applied once it is approved. */
  async function askForNewDates(
    tx: Tx,
    context: AwardContext,
    input: NewDatesInput & { readonly applicationId: string },
  ): Promise<{ variationId: string }> {
    const { applicationId, ...body } = input;
    const { startsOn, endsOn, reason } = newDatesInputSchema.parse(body);
    if (await isClosed(tx, applicationId)) throw deps.refuse(409, awardMessages.closed);
    const { awardMinor } = await currentAward(tx, applicationId);
    if (awardMinor === null) throw deps.refuse(409, awardMessages.notAwarded);
    const now = await grantDates(tx, applicationId);
    if (now.heldBy === 'fellowship') throw deps.refuse(409, termsMessages.heldByFellowship);
    refuseFarOff(deps, { startsOn, endsOn }, { ...now });
    await settleStale(tx, context, applicationId);
    if (await variationWaits(tx, applicationId, 'dates')) {
      throw deps.refuse(409, termsMessages.datesWaiting);
    }
    // A start left out stays as it is, and so does one already recorded.
    const start = startsOn ?? now.startsOn;
    if (start !== null && start > endsOn) {
      throw deps.refuse(400, termsMessages.endBeforeStart, [
        { field: 'endsOn', message: termsMessages.endBeforeStart },
      ]);
    }
    if (start === now.startsOn && endsOn === now.endsOn) {
      throw deps.refuse(409, termsMessages.sameDates);
    }
    const requestId = await context.workflow.request({
      definitionKey: VARIATION_WORKFLOW,
      stepId: VARIATION_STEP,
      // The commitment the approvers sign off stays as it is, for longer or for less time.
      governed: {
        action: 'variation',
        amountMinor: awardMinor,
        currency: await applicationCurrency(tx, applicationId),
      },
    });
    const { id } = await awardDb(tx)
      .insertInto('grants.variation')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        application_id: applicationId,
        kind: 'dates' as const,
        reason,
        award_before_minor: awardMinor,
        award_after_minor: awardMinor,
        payments: '[]',
        starts_before: now.startsOn,
        starts_after: start,
        ends_before: now.endsOn,
        ends_after: endsOn,
        approval_request_id: requestId,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'grants.application.variation_requested',
      entityId: applicationId,
      changes: {
        'grants.variation.id': { after: id },
        'grants.variation.kind': { after: 'dates' },
      },
    });
    return { variationId: id };
  }

  /** Moves a report's due date, keeping where it moved from and why. */
  async function moveReport(
    tx: Tx,
    context: Pick<GrantsContext, 'audit' | 'membership'>,
    input: ReportDueDateInput & { readonly applicationId: string; readonly reportId: string },
  ): Promise<{ changeId: string }> {
    const { applicationId, reportId, ...body } = input;
    const { dueOn, reason } = reportDueDateInputSchema.parse(body);
    const row = await selectReports(tx)
      .where('p.application_id', '=', applicationId)
      .where('p.id', '=', reportId)
      .executeTakeFirst();
    if (row === undefined) throw deps.notFound();
    if (await isClosed(tx, applicationId)) throw deps.refuse(409, awardMessages.closed);
    if (row.state !== 'due' && row.state !== 'returned') {
      throw deps.refuse(409, termsMessages.reportSent);
    }
    if (row.due_on === dueOn) throw deps.refuse(409, termsMessages.sameDueDate);
    await refuseDueBeforeStart(deps, tx, applicationId, dueOn);
    const { id } = await termsDb(tx)
      .insertInto('grants.report_date_change')
      .values((eb) => ({
        tenant_id: eb.fn<string>('app.current_tenant_id', []),
        report_id: row.id,
        due_before: row.due_on,
        due_after: dueOn,
        reason,
        created_by: context.membership.id,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    // A period worked out from the old due date is written down first, so more
    // time to write a report does not change the months its figures are for.
    const covers = row.covers_to === null ? coversOf(row) : null;
    await reportDb(tx)
      .updateTable('grants.progress_report')
      .set({
        due_on: dueOn,
        ...(covers === null ? {} : { covers_from: covers.from, covers_to: covers.to }),
      })
      .where('id', '=', row.id)
      .execute();
    await context.audit.record({
      action: 'grants.application.progress_report_moved',
      entityId: applicationId,
      changes: {
        'grants.progress_report.id': { after: row.id },
        'grants.progress_report.due_on': { before: row.due_on, after: dueOn },
      },
    });
    return { changeId: id };
  }

  return { askForNewDates, moveReport };
}
