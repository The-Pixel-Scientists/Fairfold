// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the decision pages read and send. Defined once, here, so useLoad
// reads again only when a page asks it to.

import { call } from '@pixel-scientists/domain/api';
import type { OpenedAt } from '@pixel-scientists/ui/tool';

import {
  askAwardApproval,
  correctFeedback,
  getDecisionReasons,
  getReasonFigures,
  linkAwardBoardDecision,
  listAwardBoardDecisions,
  listDecisions,
  listFeedbackCorrections,
  MAX_DECISIONS,
  previewDecisionEmail,
  recordDecision,
  recordDecisions,
  releaseDecisions,
  sendDecisionEmails,
  setDecisionReasons,
} from '../../contracts/index.ts';
import type {
  BulkDecisionInput,
  OneDecisionInput,
  DecisionReasonsInput,
  DecisionRow,
  FeedbackCorrectionInput,
} from '../../contracts/index.ts';
import { loadRoundNames } from '../assessment/loaders.ts';

export const loadDecisions = (roundId: string) => call(listDecisions, { params: { roundId } });

/** A round's decisions, and its programme's name when it can be read: the page works without it. */
export async function loadDecisionPage(roundId: string) {
  const [list, names] = await Promise.all([loadDecisions(roundId), loadRoundNames(roundId)]);
  return { list, programme: names?.programme ?? null };
}

export type DecisionPage = Awaited<ReturnType<typeof loadDecisionPage>>;

export const record = (submissionId: string, body: OneDecisionInput, options: OpenedAt) =>
  call(recordDecision, { params: { submissionId }, body }, options);

/** Changes the feedback on a released decision, saying why. */
export const correct = (submissionId: string, body: FeedbackCorrectionInput, options: OpenedAt) =>
  call(correctFeedback, { params: { submissionId }, body }, options);

/** What the feedback said before each change since the release, newest first. */
export const loadCorrections = async (submissionId: string) =>
  (await call(listFeedbackCorrections, { params: { submissionId } })).corrections;

export const recordMany = (roundId: string, decisions: BulkDecisionInput['decisions']) =>
  call(recordDecisions, { params: { roundId }, body: { decisions } });

export const loadEmail = (submissionId: string) =>
  call(previewDecisionEmail, { params: { submissionId } });

/**
 * Releases the decisions the person has just checked, by name. A round with
 * more than a request may name is released as a whole instead. Either is
 * refused if one has changed since these were read.
 */
export function releaseChecked(roundId: string, rows: readonly DecisionRow[]) {
  const times = rows.flatMap(({ decision }) => decision?.updatedAt ?? []);
  // An older server gives no times, and then there is nothing to compare.
  const read = times.length === rows.length ? { readAt: times } : {};
  const submissionIds = rows.map((row) => row.submissionId);
  return call(releaseDecisions, {
    params: { roundId },
    body:
      submissionIds.length <= MAX_DECISIONS
        ? { release: 'chosen', submissionIds, ...read }
        : { release: 'all', ...read },
  });
}

export const sendUnsent = (roundId: string) => call(sendDecisionEmails, { params: { roundId } });

/** Asks again for approval of an award under the delegated authority (#334). */
export const askApproval = (submissionId: string) =>
  call(askAwardApproval, { params: { submissionId } });

/** The decisions of the boards that decide an award. */
export const loadBoardChoices = (submissionId: string) =>
  call(listAwardBoardDecisions, { params: { submissionId } });

/** Names the board's decision that approves an award, or none. */
export const linkBoardDecision = (
  submissionId: string,
  boardDecisionId: string | null,
  options: { readonly openedAt?: string },
) => call(linkAwardBoardDecision, { params: { submissionId }, body: { boardDecisionId } }, options);

export const loadReasons = () => call(getDecisionReasons, {});

export const saveReasons = (body: DecisionReasonsInput, options: { readonly openedAt?: string }) =>
  call(setDecisionReasons, { body }, options);

/** What the reasons add up to: in every round, or in the programme or round whose id is given. */
export const loadReasonFigures = (search: string) =>
  call(getReasonFigures, { query: Object.fromEntries(new URLSearchParams(search)) });
