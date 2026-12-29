// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Releasing decisions and queuing their emails (ADR 0004, ADR 0010, ADR 0020,
// architecture rules 8 and 9). The routes need a sign-in in the last five
// minutes, which the platform has checked. In one transaction, each chosen
// recorded decision is released, gets one email waiting to send with the
// programme's latest template for its outcome, records its release, and has
// a job queued to send the email (send.ts). The worker sends it, so a slow
// or failing mail server never delays or undoes a release. Only a named
// person's request releases anything.
//
// An award is released only once the organisation's delegated authority is
// met for it (#334, authority.ts), asked again now, so authority that has
// lapsed since it was recorded stops it. One that is not ready refuses the
// whole release, naming each; the console releases only those that are.

import { funderFormats } from '@pixel-scientists/db';
import { formatMoney } from '@pixel-scientists/domain/platform';

import type { ReleaseInput, ReleaseResult, EmailDelivery } from '../../contracts/index.ts';
import { applicantNames } from '../applicants.ts';
import { giveFirstCaseOfficers } from '../award/first-officer.ts';
import { publishDecisionReleased } from '../events/index.ts';
import { makeTemplateTasks } from '../tasks/make.ts';
import {
  authorityAsker,
  boardDecisionsOf,
  heldBackWords,
  requestStatuses,
  standingOf,
} from './authority.ts';
import type { DecisionArgs, DecisionDependencies } from './context.ts';
import { lastChanged, money } from './read.ts';
import { nothingSaid, saidOf } from './reasons.ts';
import { queueEmails } from './send.ts';
import { decisionsDb } from './tables.ts';

const refusals = {
  notReleasable:
    'This submission has no decision waiting to be released in this round. Remove it and try again.',
  none: 'No decisions were released. Remove the ones listed and try again.',
  since:
    'No decisions were released. Someone has changed one since you opened this page. Reload it to read them again, because a release is final.',
  heldBack:
    'No decisions were released. Some awards are not yet approved under your delegated authority: release the others, or get these approved first.',
} as const;

/** The same times, however they are ordered. */
function sameTimes(a: readonly number[], b: readonly number[]): boolean {
  const inOrder = (times: readonly number[]) => times.toSorted((x, y) => x - y);
  const other = inOrder(b);
  return a.length === b.length && inOrder(a).every((time, index) => time === other[index]);
}

export function releaseHandlers(deps: DecisionDependencies) {
  async function releaseDecisions({
    tx,
    context,
    input,
  }: DecisionArgs<{ params: { roundId: string }; body: ReleaseInput }>): Promise<ReleaseResult> {
    const { roundId } = input.params;
    const db = decisionsDb(tx);
    const round = await db
      .selectFrom('grants.round')
      .select('programme_id')
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();

    // Recorded, unreleased decisions of submitted applications, locked in id order.
    let query = db
      .selectFrom('grants.decision as d')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .select([
        'd.id',
        'd.outcome',
        'd.amount_minor',
        'd.currency',
        'd.recorded_by',
        'd.approval_request_id',
        'd.board_decision_id',
        'd.updated_at',
        'a.id as application_id',
        'a.organisation_id',
        'a.applicant_person_id',
      ])
      .where('a.round_id', '=', roundId)
      .where('a.status', '=', 'submitted')
      .where('d.released_at', 'is', null);
    if (input.body.release === 'chosen') {
      query = query.where('a.id', 'in', input.body.submissionIds);
    }
    const decisions = await query.orderBy('d.id').forUpdate('d').execute();

    if (input.body.release === 'chosen') {
      const found = new Set(decisions.map((decision) => decision.application_id));
      const problems = input.body.submissionIds.flatMap((id, index) =>
        found.has(id)
          ? []
          : [{ field: `body.submissionIds.${index}`, message: refusals.notReleasable }],
      );
      if (problems.length > 0) throw deps.refuse(409, refusals.none, problems);
    }

    const awards = decisions.flatMap((decision) =>
      decision.outcome === 'accepted' && decision.amount_minor !== null
        ? [{ ...decision, amount_minor: decision.amount_minor }]
        : [],
    );
    if (awards.length > 0) {
      const ask = authorityAsker(context.workflow);
      const requests = await requestStatuses(
        tx,
        awards.map((award) => award.approval_request_id),
      );
      const boards = await boardDecisionsOf(
        deps,
        tx,
        awards.map((award) => award.board_decision_id),
      );
      const formats = await funderFormats(tx);
      const held: { applicationId: string; partyId: string; words: string }[] = [];
      for (const award of awards) {
        const standing = await standingOf(
          context.workflow,
          await ask(Number(award.amount_minor), award.currency),
          award,
          award.approval_request_id === null ? undefined : requests.get(award.approval_request_id),
          (id) => boards.get(id)?.boardId,
        );
        if (standing !== null && !standing.ready) {
          held.push({
            applicationId: award.application_id,
            partyId: award.organisation_id ?? award.applicant_person_id,
            words: heldBackWords(
              standing.state,
              formatMoney(money(award.amount_minor, award.currency), formats),
            ),
          });
        }
      }
      if (held.length > 0) {
        const names = await applicantNames(
          tx,
          held.map(({ partyId }) => partyId),
        );
        const chosen = input.body.release === 'chosen' ? input.body.submissionIds : [];
        throw deps.refuse(
          409,
          refusals.heldBack,
          held.map(({ applicationId, partyId, words }) => {
            const index = chosen.indexOf(applicationId);
            return {
              field: index < 0 ? 'body.release' : `body.submissionIds.${index}`,
              message: `${names.get(partyId) ?? 'An applicant'}: ${words}`,
            };
          }),
        );
      }
    }

    // After the awards still held back: whoever read the page left those out, and is told of them first.
    const { readAt } = input.body;
    if (readAt !== undefined) {
      const said = await saidOf(
        tx,
        decisions.map((decision) => decision.id),
      );
      const now = decisions.map((decision) =>
        Date.parse(lastChanged(decision.updated_at, said.get(decision.id) ?? nothingSaid)),
      );
      if (!sameTimes(now, readAt.map(Date.parse))) throw deps.refuse(409, refusals.since);
    }

    if (decisions.length > 0) {
      const templates = new Map(
        (
          await db
            .selectFrom('grants.email_template_version')
            .select(['id', 'outcome'])
            .distinctOn('outcome')
            .where('programme_id', '=', round.programme_id)
            .orderBy('outcome')
            .orderBy('version', 'desc')
            .execute()
        ).map((template) => [template.outcome, template.id]),
      );
      const actor = context.membership.id;
      for (const decision of decisions) {
        const released = await db
          .updateTable('grants.decision')
          .set({ released_by: actor, updated_by: actor })
          .where('id', '=', decision.id)
          .returning('released_at')
          .executeTakeFirstOrThrow();
        await context.audit.record({
          action: 'grants.decision.released',
          entityId: decision.id,
          changes: {
            'grants.decision.released_by': { before: null, after: actor },
            'grants.decision.released_at': {
              before: null,
              after: released.released_at?.toISOString() ?? null,
            },
          },
        });
        if (released.released_at === null) throw new Error('The release time was not set.');
        await publishDecisionReleased(
          tx,
          deps,
          { requestId: context.requestId, membershipId: actor },
          {
            id: decision.id,
            applicationId: decision.application_id,
            roundId,
            organisationId: decision.organisation_id,
            recipientPersonId: decision.applicant_person_id,
            releasedAt: released.released_at,
          },
        );
      }
      const awards = decisions
        .filter((decision) => decision.outcome === 'accepted')
        .map((decision) => decision.application_id);
      await giveFirstCaseOfficers(tx, context.audit, awards, actor);
      await makeTemplateTasks(tx, deps.tasks, context.audit, 'award_released', awards);
      const emails = await db
        .insertInto('grants.decision_email')
        .values((eb) =>
          decisions.map((decision) => ({
            tenant_id: eb.fn<string>('app.current_tenant_id', []),
            decision_id: decision.id,
            recipient_person_id: decision.applicant_person_id,
            template_version_id:
              templates.get(decision.outcome) ??
              (() => {
                throw new Error('The programme has no email template for this outcome.');
              })(),
            created_by: actor,
            updated_by: actor,
          })),
        )
        .returning('id')
        .execute();
      await queueEmails(
        tx,
        deps,
        context,
        emails.map(({ id }) => id),
      );
    }
    return { released: decisions.length, sent: 0, failed: 0, pending: decisions.length };
  }

  async function sendDecisionEmails({
    tx,
    context,
    input,
  }: DecisionArgs<{ params: { roundId: string } }>): Promise<EmailDelivery> {
    const { roundId } = input.params;
    const db = decisionsDb(tx);
    const round = await db
      .selectFrom('grants.round')
      .select('id')
      .where('id', '=', roundId)
      .executeTakeFirst();
    if (round === undefined) throw deps.notFound();

    // The round's unsent emails: waiting to send, or failed. Each is queued, and recorded as resent if its job was added.
    const unsent = await db
      .selectFrom('grants.decision_email as e')
      .innerJoin('grants.decision as d', 'd.id', 'e.decision_id')
      .innerJoin('grants.application as a', 'a.id', 'd.application_id')
      .select('e.id')
      .where('a.round_id', '=', roundId)
      .where('e.status', 'in', ['pending', 'failed'])
      .orderBy('e.id')
      .execute();
    const queued = await queueEmails(
      tx,
      deps,
      context,
      unsent.map(({ id }) => id),
    );
    for (const id of queued) {
      await context.audit.record({ action: 'grants.decision_email.resent', entityId: id });
    }
    return { sent: 0, failed: 0, pending: unsent.length };
  }

  return { releaseDecisions, sendDecisionEmails };
}
