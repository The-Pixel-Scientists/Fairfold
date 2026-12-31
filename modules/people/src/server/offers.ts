// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Offers, and the checks before someone starts. Making an offer records why
// this candidate, and moves them to the offer stage. Accepting one does not
// hire them: a member does that, once they have seen the checks. A check is
// kept as who saw it, when and at what level, and never the document or
// what it says (ADR 0041).

import { funderToday } from '@pixel-scientists/db';

import type {
  Candidate,
  OfferCheckInput,
  OfferInput,
  OfferStatusInput,
} from '../contracts/index.ts';
import { candidateHandlers, type CandidateParams } from './candidates.ts';
import {
  helpers,
  peopleDb,
  tenant,
  tenantOf,
  type Args,
  type PeopleContext,
  type PeopleDependencies,
  type Tx,
} from './context.ts';
import { moving } from './moves.ts';
import { firstStage, inUse, readLists, readStages } from './settings.ts';

/** The candidate's offer that is waiting for an answer or was accepted, if there is one. */
export async function openOffer(tx: Tx, candidateId: string) {
  return peopleDb(tx)
    .selectFrom('people.offer')
    .select((eb) => ['id', 'status', eb.cast<string | null>('reply_by', 'text').as('reply_by')])
    .where('candidate_id', '=', candidateId)
    .where('status', 'in', ['made', 'accepted'])
    .forUpdate()
    .executeTakeFirst();
}

/** Records the answer to an offer. */
export async function answerOffer(
  tx: Tx,
  context: PeopleContext,
  offerId: string,
  answer: { readonly status: 'accepted' | 'declined'; readonly note: string; readonly at: Date },
): Promise<void> {
  await peopleDb(tx)
    .updateTable('people.offer')
    .set({
      status: answer.status,
      answered_at: answer.at,
      answer_note: answer.note,
      updated_by: context.membership.id,
    })
    .where('id', '=', offerId)
    .execute();
  await context.audit.record({
    action: 'people.offer.answered',
    entityId: offerId,
    changes: { 'people.offer.status': { before: 'made', after: answer.status } },
  });
}

export function offerHandlers(deps: PeopleDependencies) {
  const { refuse, field, now } = helpers(deps);
  const { hold, notApplied, move, tell } = moving(deps);
  const { toCandidate, requireNamed } = candidateHandlers(deps);

  async function makeOffer({
    tx,
    context,
    input,
  }: Args<CandidateParams & { body: OfferInput }>): Promise<Candidate> {
    const { candidateId } = input.params;
    const { body } = input;
    const db = peopleDb(tx);
    // Nobody offers a job to someone they are still shortlisting blind.
    await requireNamed(tx, context, candidateId);
    const row = await hold(tx, candidateId);
    await notApplied(tx, context, [row]);
    if (row.ended_at !== null) throw refuse('ended');
    if ((await openOffer(tx, candidateId)) !== undefined) throw refuse('offerOpen');
    const stage = firstStage(await readStages(tx), 'offer');
    if (stage === undefined) throw refuse('offerStage');
    if (body.replyBy !== null && body.replyBy < (await funderToday(tx, now()))) {
      throw field('replyBy', 'pastDay');
    }
    const by = context.membership.id;
    const { currency } = await tenantOf(tx);
    // A second offer to someone already at the stage still records why.
    await move(tx, context, row, { to: stage, note: body.why });
    const { id } = await db
      .insertInto('people.offer')
      .values((eb) => ({
        tenant_id: tenant(eb),
        candidate_id: candidateId,
        salary_minor: body.salaryMinor,
        currency: body.salaryMinor === null ? null : currency,
        salary_per: body.salaryPer,
        starts_on: body.startsOn,
        reply_by: body.replyBy,
        terms: body.terms,
        created_by: by,
        updated_by: by,
      }))
      .returning('id')
      .executeTakeFirstOrThrow();
    const checks = inUse(await readLists(tx), 'offer_check');
    if (checks.length > 0) {
      await db
        .insertInto('people.offer_check')
        .values((eb) =>
          checks.map((check) => ({
            tenant_id: tenant(eb),
            candidate_id: candidateId,
            item_id: check.id,
            created_by: by,
            updated_by: by,
          })),
        )
        .onConflict((oc) => oc.columns(['tenant_id', 'candidate_id', 'item_id']).doNothing())
        .execute();
    }
    await context.audit.record({ action: 'people.offer.made', entityId: id });
    if (body.tell) await tell(tx, context, row, 'offer');
    return toCandidate(tx, context, candidateId);
  }

  async function settleOffer({
    tx,
    context,
    input,
  }: Args<CandidateParams & { body: OfferStatusInput }>): Promise<Candidate> {
    const { candidateId } = input.params;
    const { status, note } = input.body;
    await notApplied(tx, context, [await hold(tx, candidateId)]);
    const offer = await openOffer(tx, candidateId);
    if (offer === undefined) throw refuse('offerDone');
    if (status === 'withdrawn') {
      await peopleDb(tx)
        .updateTable('people.offer')
        .set({
          status,
          answered_at: null,
          answer_note: note,
          updated_by: context.membership.id,
        })
        .where('id', '=', offer.id)
        .execute();
      await context.audit.record({
        action: 'people.offer.withdrawn',
        entityId: offer.id,
        changes: { 'people.offer.status': { before: offer.status, after: status } },
      });
    } else {
      if (offer.status !== 'made') throw refuse('offerDone');
      await answerOffer(tx, context, offer.id, { status, note, at: now() });
    }
    return toCandidate(tx, context, candidateId);
  }

  async function recordOfferCheck({
    tx,
    context,
    input,
  }: Args<{
    params: { candidateId: string; itemId: string };
    body: OfferCheckInput;
  }>): Promise<Candidate> {
    const { candidateId, itemId } = input.params;
    const { seenOn, level } = input.body;
    await notApplied(tx, context, [await hold(tx, candidateId)]);
    if (seenOn !== null && seenOn > (await funderToday(tx, now()))) {
      throw field('seenOn', 'futureDay');
    }
    const by = context.membership.id;
    // The candidate is held, so nobody else changes it between this read and the save.
    const before = await peopleDb(tx)
      .selectFrom('people.offer_check')
      .select((eb) => ['level', 'seen_by', eb.cast<string | null>('seen_on', 'text').as('seen_on')])
      .where('candidate_id', '=', candidateId)
      .where('item_id', '=', itemId)
      .executeTakeFirst();
    const after = {
      seen_on: seenOn,
      seen_by: seenOn === null ? null : by,
      level: seenOn === null ? '' : level,
    };
    const row = await peopleDb(tx)
      .updateTable('people.offer_check')
      .set({ ...after, updated_by: by })
      .where('candidate_id', '=', candidateId)
      .where('item_id', '=', itemId)
      .returning('id')
      .executeTakeFirst();
    if (row === undefined || before === undefined) throw deps.notFound();
    await context.audit.record({
      action: 'people.offer_check.recorded',
      entityId: row.id,
      changes: Object.fromEntries(
        (['seen_on', 'seen_by', 'level'] as const).flatMap((column) =>
          before[column] === after[column]
            ? []
            : [
                [
                  `people.offer_check.${column}`,
                  { before: before[column] || null, after: after[column] || null },
                ],
              ],
        ),
      ),
    });
    return toCandidate(tx, context, candidateId);
  }

  return { makeOffer, settleOffer, recordOfferCheck };
}
