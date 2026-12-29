// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Recording and changing decisions (ADR 0004, architecture rules 8 and 9).
// A decision is private: nothing here tells the applicant or sends an email.
// Every item is checked before any is written, so a request records all of
// its decisions or none. The applications are locked in id order, so a
// withdrawal or a second request waits its turn; a release in flight holds
// its decisions, and the update then finds them released. The database
// refuses a decision on an application that is not submitted and any change
// to a released one; the checks here say why in plain words.
//
// An award goes through the organisation's delegated authority (#334,
// authority.ts): recording one that needs approval asks for it in the same
// transaction, and changing one drops its approval or board's decision, so
// it is approved again. A change to an award waiting for approval withdraws
// the request where the person changing it asked for it, and is refused
// where someone else did.
//
// The reasons and the feedback (ADR 0115) are no part of the award, so they
// may change while it waits, and changing them asks for nothing again.

import { funderFormats, type AuditChanges } from '@pixel-scientists/db';
import { formatMoney, messages, type FieldProblem } from '@pixel-scientists/domain/platform';
import { partiesGone } from '@pixel-scientists/party/server';

import type {
  BulkDecisionInput,
  Decision,
  DecisionInput,
  OneDecisionInput,
  Recorded,
} from '../../contracts/index.ts';
import { readRound } from '../programme/read.ts';
import { askApproval, authorityAsker, needsRequest, requestStatuses } from './authority.ts';
import type { DecisionArgs, DecisionDependencies } from './context.ts';
import { lastChanged, toDecision } from './read.ts';
import {
  holdReasons,
  namesOf,
  nothingSaid,
  readReasons,
  saidOf,
  sayNext,
  saysTheSame,
  writeSaid,
} from './reasons.ts';
import { decisionsDb } from './tables.ts';

const refusals = {
  missing: 'This is not a submission in this round. Remove it and try again.',
  withdrawn:
    'This submission was withdrawn, so it cannot be given a decision. Remove it and try again.',
  released: 'This decision has been released, so it can no longer change.',
  none: 'No decisions were recorded. Fix the ones listed and try again.',
  reason: 'Choose reasons from the list. This one is not offered.',
  erased:
    'This applicant’s details have been erased, so no feedback can be written about them. Leave it blank, or take them out and try again.',
  since:
    'Someone else has changed this decision since you opened the page. Reload the page to see it.',
  waiting:
    'Someone else asked for approval of this award, so it cannot change while it waits. Ask them to withdraw the request, or wait for the decision.',
} as const;

interface Item {
  readonly submissionId: string;
  readonly decision: DecisionInput;
  /** The path of the decision in the request, for the problems it causes. */
  readonly field: string;
  /** When it was last changed as the person read it, or null for none then. Left out, nothing is compared. */
  readonly readAt?: string | null | undefined;
}

const REASONS = 'grants.decision_feedback.reasons';
const FEEDBACK = 'grants.decision_feedback.feedback';

const column = (name: string) => `grants.decision.${name}`;

const asNumber = (amountMinor: string | null) =>
  amountMinor === null ? null : Number(amountMinor);

export function recordHandlers(deps: DecisionDependencies) {
  /** Records or changes each item's decision, and returns how many differed from what was there. */
  async function recordItems(
    { tx, context }: Pick<DecisionArgs<unknown>, 'tx' | 'context'>,
    roundId: string,
    items: readonly Item[],
  ): Promise<number> {
    const round = await readRound(tx, roundId);
    if (round === undefined) throw deps.notFound();
    const db = decisionsDb(tx);
    const ids = items.map((item) => item.submissionId);
    const applications = new Map(
      (
        await db
          .selectFrom('grants.application')
          .select(['id', 'round_id', 'status', 'applicant_person_id'])
          .where('id', 'in', ids)
          .orderBy('id')
          .forUpdate()
          .execute()
      ).map((row) => [row.id, row]),
    );
    const before = new Map(
      (
        await db
          .selectFrom('grants.decision')
          .select([
            'id',
            'application_id',
            'outcome',
            'amount_minor',
            'released_at',
            'updated_at',
            'approval_request_id',
            'board_decision_id',
          ])
          .where('application_id', 'in', ids)
          .execute()
      ).map((row) => [row.application_id, row]),
    );

    const actor = context.membership.id;
    const requests = await requestStatuses(
      tx,
      [...before.values()].map((row) => row.approval_request_id),
    );
    /** The pending request a change to this decision would end, and who asked for it. */
    const waitingOn = (submissionId: string) => {
      const requestId = before.get(submissionId)?.approval_request_id ?? null;
      const request = requestId === null ? undefined : requests.get(requestId);
      return requestId !== null && request?.status === 'pending'
        ? { requestId, requestedBy: request.requestedBy }
        : undefined;
    };
    const saidBefore = await saidOf(
      tx,
      [...before.values()].map((row) => row.id),
    );
    const said = (submissionId: string) =>
      saidBefore.get(before.get(submissionId)?.id ?? '') ?? nothingSaid;
    /** When a decision was last changed, as the list answers it. */
    const changedAt = (submissionId: string) => {
      const row = before.get(submissionId);
      return row === undefined ? null : lastChanged(row.updated_at, said(submissionId));
    };
    await holdReasons(tx, 'shared');
    const { reasons: list } = await readReasons(tx);
    const offered = new Set(list.filter(({ used }) => used).map(({ key }) => key));
    /** The reasons as the list names them today, since a key says nothing once the list changes. */
    const named = namesOf(list);
    /** Nothing more is written about someone whose details were erased (migration 0530). */
    const erased = await partiesGone(
      tx,
      [...applications.values()].map((row) => row.applicant_person_id),
    );
    /** The outcome and amount are as they were, whatever is said about them. */
    const unchanged = (submissionId: string, decision: DecisionInput) => {
      const previous = before.get(submissionId);
      return (
        previous?.outcome === decision.outcome &&
        asNumber(previous.amount_minor) ===
          (decision.outcome === 'accepted' ? decision.amount.amountMinor : null)
      );
    };

    const formats = await funderFormats(tx);
    const range = `Enter an amount between ${formatMoney(round.awardMinimum, formats)} and ${formatMoney(round.awardMaximum, formats)}.`;
    const outOfRange: FieldProblem[] = [];
    const unfit: FieldProblem[] = [];
    for (const { submissionId, decision, field, readAt } of items) {
      const application = applications.get(submissionId);
      const message =
        application === undefined ||
        application.status === 'draft' ||
        application.round_id !== roundId
          ? refusals.missing
          : application.status === 'withdrawn'
            ? refusals.withdrawn
            : before.get(submissionId)?.released_at
              ? refusals.released
              : undefined;
      const blocked =
        message === undefined &&
        !unchanged(submissionId, decision) &&
        (waitingOn(submissionId)?.requestedBy ?? actor) !== actor;
      if (message !== undefined || blocked) {
        unfit.push({ field, message: message ?? refusals.waiting });
      } else if (readAt !== undefined && readAt !== changedAt(submissionId)) {
        unfit.push({ field, message: refusals.since });
      } else if (
        decision.outcome === 'accepted' &&
        decision.amount.currency !== round.awardMinimum.currency
      ) {
        // An award is in its round's currency (#144).
        outOfRange.push({
          field: `${field}.amount`,
          message: `Enter the amount in ${round.awardMinimum.currency}, the currency of this round.`,
        });
      } else if (
        decision.outcome === 'accepted' &&
        (decision.amount.amountMinor < round.awardMinimum.amountMinor ||
          decision.amount.amountMinor > round.awardMaximum.amountMinor)
      ) {
        outOfRange.push({ field: `${field}.amount`, message: range });
      } else if (
        erased.has(application?.applicant_person_id ?? '') &&
        ![said(submissionId).feedback, '', undefined].includes(decision.feedback)
      ) {
        unfit.push({ field, message: refusals.erased });
      } else if (decision.outcome !== 'accepted') {
        // One switched off since stays on a decision that already gives it.
        const kept = said(submissionId).reasons;
        (decision.reasons ?? []).forEach((reason, index) => {
          if (!offered.has(reason) && !kept.includes(reason)) {
            outOfRange.push({
              field: `${field}.reasons.${String(index)}`,
              message: refusals.reason,
            });
          }
        });
      }
    }
    const problems = outOfRange.length > 0 ? outOfRange : unfit;
    const [first] = problems;
    if (first !== undefined) {
      const detail =
        items.length === 1
          ? first.message
          : outOfRange.length > 0
            ? messages.fixFields
            : refusals.none;
      throw deps.refuse(outOfRange.length > 0 ? 400 : 409, detail, problems);
    }

    const ask = authorityAsker(context.workflow);
    let written = 0;
    for (const { submissionId, decision } of items) {
      const amountMinor = decision.outcome === 'accepted' ? decision.amount.amountMinor : null;
      const previous = before.get(submissionId);
      const saidThen = said(submissionId);
      const saidNow = sayNext(decision, saidThen, previous?.outcome);
      const saysNew = !saysTheSame(saidThen, saidNow);
      // Which reasons changed, and that the feedback did, but never its words.
      const saidChange: AuditChanges = {
        ...(saidThen.reasons.length === 0 && saidNow.reasons.length === 0
          ? {}
          : { [REASONS]: { before: named(saidThen.reasons), after: named(saidNow.reasons) } }),
        ...(saidThen.feedback === saidNow.feedback ? {} : { [FEEDBACK]: {} }),
      };
      if (previous !== undefined && unchanged(submissionId, decision)) {
        if (!saysNew) continue;
        // Held until this commits, so a release waits; one that committed first is refused in words.
        const held = await db
          .selectFrom('grants.decision')
          .select('id')
          .where('id', '=', previous.id)
          .where('released_at', 'is', null)
          .forUpdate()
          .executeTakeFirst();
        if (held === undefined) throw deps.refuse(409, refusals.released);
        await writeSaid(tx, previous.id, saidNow, actor);
        await context.audit.record({
          action: 'grants.decision.changed',
          entityId: previous.id,
          changes: saidChange,
        });
        written++;
        continue;
      }
      const waiting = waitingOn(submissionId);
      if (waiting !== undefined) {
        await context.workflow.withdraw(waiting.requestId, 'changes_needed');
      }
      const values = {
        outcome: decision.outcome,
        amount_minor: amountMinor,
        currency: decision.outcome === 'accepted' ? decision.amount.currency : null,
        recorded_by: actor,
        updated_by: actor,
      };
      let id: string | undefined;
      if (previous === undefined) {
        ({ id } = await db
          .insertInto('grants.decision')
          .values((eb) => ({
            ...values,
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            application_id: submissionId,
            created_by: actor,
          }))
          .returning('id')
          .executeTakeFirstOrThrow());
      } else {
        id = (
          await db
            .updateTable('grants.decision')
            // A changed award is approved again (migration 0387).
            .set({ ...values, approval_request_id: null, board_decision_id: null })
            .where('id', '=', previous.id)
            .returning('id')
            .executeTakeFirst()
        )?.id;
        // A release that committed first leaves no unreleased row to update.
        if (id === undefined) throw deps.refuse(409, refusals.released);
      }
      if (saysNew) await writeSaid(tx, id, saidNow, actor);
      let requestId: string | null = null;
      if (decision.outcome === 'accepted') {
        const answer = await ask(decision.amount.amountMinor, decision.amount.currency);
        if (await needsRequest(context.workflow, answer, actor)) {
          requestId = await askApproval(context.workflow, {
            amount_minor: String(decision.amount.amountMinor),
            currency: decision.amount.currency,
          });
          await db
            .updateTable('grants.decision')
            .set({ approval_request_id: requestId, updated_by: actor })
            .where('id', '=', id)
            .execute();
        }
      }
      const approvalBefore = previous?.approval_request_id ?? null;
      const boardBefore = previous?.board_decision_id ?? null;
      await context.audit.record({
        action: previous === undefined ? 'grants.decision.recorded' : 'grants.decision.changed',
        entityId: id,
        changes: {
          [column('outcome')]: { before: previous?.outcome ?? null, after: decision.outcome },
          [column('amount_minor')]: {
            before: asNumber(previous?.amount_minor ?? null),
            after: amountMinor,
          },
          ...(approvalBefore === requestId
            ? {}
            : { [column('approval_request_id')]: { before: approvalBefore, after: requestId } }),
          ...(boardBefore === null
            ? {}
            : { [column('board_decision_id')]: { before: boardBefore, after: null } }),
          ...saidChange,
        },
      });
      written++;
    }
    return written;
  }

  async function recordDecision({
    tx,
    context,
    input,
  }: DecisionArgs<{
    params: { submissionId: string };
    body: OneDecisionInput;
  }>): Promise<Decision> {
    const { submissionId } = input.params;
    const { first, ...decision } = input.body;
    const application = await decisionsDb(tx)
      .selectFrom('grants.application')
      .select('round_id')
      .where('id', '=', submissionId)
      .where('status', '<>', 'draft')
      .executeTakeFirst();
    if (application === undefined) throw deps.notFound();
    await recordItems({ tx, context }, application.round_id, [
      { submissionId, decision, field: 'body', readAt: first === true ? null : undefined },
    ]);
    const row = await decisionsDb(tx)
      .selectFrom('grants.decision')
      .select([
        'id',
        'outcome',
        'amount_minor',
        'currency',
        'recorded_at',
        'released_at',
        'updated_at',
      ])
      .where('application_id', '=', submissionId)
      .executeTakeFirstOrThrow();
    return toDecision(row, (await saidOf(tx, [row.id])).get(row.id) ?? nothingSaid);
  }

  async function recordDecisions({
    tx,
    context,
    input,
  }: DecisionArgs<{ params: { roundId: string }; body: BulkDecisionInput }>): Promise<Recorded> {
    const recorded = await recordItems(
      { tx, context },
      input.params.roundId,
      input.body.decisions.map(({ submissionId, decision, readAt }, index) => ({
        submissionId,
        decision,
        readAt,
        field: `body.decisions.${index}.decision`,
      })),
    );
    return { recorded };
  }

  return { recordDecision, recordDecisions };
}
