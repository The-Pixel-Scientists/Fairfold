// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Decision routes (ADR 0004, ADR 0010, ADR 0020), for any round or
// submission in the tenant. Recording a decision and telling the applicant
// are separate steps (architecture rule 8), and each is a named person's
// action (rule 9):
//
// - Members with `grants.decisions.record` list, record, change and preview
//   decisions. Recording sends nothing, and the applicant sees nothing of
//   it. Each records `grants.decision.recorded` or `.changed`, with the
//   outcome and amount. A released decision cannot change: 409.
// - Members with `grants.decisions.release`, having signed in again in the
//   last 5 minutes, release decisions. In one transaction, each chosen
//   decision is released, gets one email row waiting to send with the
//   programme's latest template version for its outcome, and records
//   `grants.decision.released`. After that commits, the request sends up to
//   500 of the round's waiting emails, each recording
//   `grants.decision_email.sent` or `.failed`.
// - Sending again tries the round's emails waiting to send or not sent the
//   same way, recording `grants.decision_email.resent` for each.
// - An award goes through the organisation's delegated authority (#334):
//   recording one whose amount needs approval asks for it, a board's award
//   names the board's decision, and a release refuses any award that is not
//   ready. Asking again and naming the board's decision take
//   `grants.decisions.record`.
// - A decision with no award may give reasons from the organisation's own
//   list, and any decision may have feedback (ADR 0115). Reasons are staff's
//   alone. Feedback reaches the applicant with the release. Recording says
//   which reasons changed, and never the feedback's words.
// - Members with `grants.decisions.release`, having signed in again, correct
//   the feedback on a released decision, saying why. What it said before is
//   kept, and records `grants.decision.feedback_corrected`. Nothing else
//   about a released decision changes, and no email is sent.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { z } from 'zod';

import { boardDecisionSchema } from '../programme/case.ts';
import {
  awardAuthoritySchema,
  namedBoardDecisionSchema,
  decisionListSchema,
  decisionSchema,
  emailDeliverySchema,
  emailPreviewSchema,
  recordedSchema,
  releaseResultSchema,
} from './answers.ts';
import {
  boardDecisionLinkSchema,
  bulkDecisionInputSchema,
  oneDecisionInputSchema,
  releaseInputSchema,
} from './inputs.ts';
import {
  decisionReasonsInputSchema,
  feedbackCorrectionInputSchema,
  feedbackCorrectionsSchema,
  reasonFiguresQuerySchema,
  reasonFiguresSchema,
  savedDecisionReasonsSchema,
} from './reasons.ts';

const staff = { audience: 'console', module: 'grants', scope: 'tenant' } as const;

const record = { ...staff, permission: 'grants.decisions.record' } as const;

const release = { ...staff, permission: 'grants.decisions.release', stepUp: true } as const;

const round = { params: z.strictObject({ roundId: idSchema }) } as const;

const submission = { params: z.strictObject({ submissionId: idSchema }) } as const;

export const listDecisions = defineRoute({
  ...record,
  ...round,
  method: 'GET',
  path: '/console/rounds/:roundId/decisions',
  summary: "List a round's submissions with mean scores, decisions and the total awarded",
  responses: { 200: decisionListSchema },
});

export const recordDecision = defineRoute({
  ...record,
  ...submission,
  method: 'PUT',
  refusesStale: true,
  path: '/console/submissions/:submissionId/decision',
  summary: "Record or change a submission's unreleased decision, without telling the applicant",
  body: oneDecisionInputSchema,
  responses: { 200: decisionSchema },
});

export const recordDecisions = defineRoute({
  ...record,
  ...round,
  method: 'POST',
  path: '/console/rounds/:roundId/decisions',
  summary: "Record or change up to 200 of a round's unreleased decisions, all or none",
  body: bulkDecisionInputSchema,
  responses: { 200: recordedSchema },
});

export const previewDecisionEmail = defineRoute({
  ...record,
  ...submission,
  method: 'GET',
  path: '/console/submissions/:submissionId/decision/email',
  summary: "Preview the email a submission's recorded decision would send",
  responses: { 200: emailPreviewSchema },
});

export const correctFeedback = defineRoute({
  ...release,
  ...submission,
  method: 'PUT',
  refusesStale: true,
  path: '/console/submissions/:submissionId/decision/feedback',
  summary: "Correct the feedback on a submission's released decision, keeping what it said before",
  body: feedbackCorrectionInputSchema,
  responses: { 200: decisionSchema },
});

export const listFeedbackCorrections = defineRoute({
  ...record,
  ...submission,
  method: 'GET',
  path: '/console/submissions/:submissionId/decision/feedback-corrections',
  summary: "What a submission's feedback said before each change since its release, newest first",
  responses: { 200: feedbackCorrectionsSchema },
});

export const releaseDecisions = defineRoute({
  ...release,
  ...round,
  method: 'POST',
  path: '/console/rounds/:roundId/decisions/release',
  summary: "Release a round's recorded decisions, all or chosen, and email the applicants",
  body: releaseInputSchema,
  responses: { 200: releaseResultSchema },
});

export const sendDecisionEmails = defineRoute({
  ...release,
  ...round,
  method: 'POST',
  path: '/console/rounds/:roundId/decision-emails/send',
  summary: "Send a round's unsent decision emails again, up to 500",
  responses: { 200: emailDeliverySchema },
});

export const askAwardApproval = defineRoute({
  ...record,
  ...submission,
  method: 'POST',
  path: '/console/submissions/:submissionId/decision/approval',
  summary:
    "Ask again for approval of a submission's unreleased award, under the delegated authority",
  responses: { 200: awardAuthoritySchema },
});

export const listAwardBoardDecisions = defineRoute({
  ...record,
  ...submission,
  method: 'GET',
  path: '/console/submissions/:submissionId/decision/board-decisions',
  summary:
    "The decisions of the boards that decide a submission's award: those made since it came in first, each newest first",
  responses: {
    200: z.object({
      /** The day the application came in, on the round's own calendar. */
      cameInOn: z.iso.date(),
      boardDecisions: z.array(boardDecisionSchema),
    }),
  },
});

export const linkAwardBoardDecision = defineRoute({
  ...record,
  ...submission,
  method: 'PUT',
  path: '/console/submissions/:submissionId/decision/board-decision',
  refusesStale: true,
  summary: "Name the board's decision that approves a submission's unreleased award",
  body: boardDecisionLinkSchema,
  responses: { 200: namedBoardDecisionSchema },
});

export const getDecisionReasons = defineRoute({
  ...staff,
  permission: 'grants.programmes.manage',
  method: 'GET',
  path: '/console/decision-reasons',
  summary: 'The reasons a decision may give for no award, as the organisation words them',
  responses: { 200: savedDecisionReasonsSchema },
});

export const setDecisionReasons = defineRoute({
  ...staff,
  permission: 'grants.programmes.manage',
  method: 'PUT',
  path: '/console/decision-reasons',
  summary: 'Name, order, add and switch off the reasons a decision may give',
  body: decisionReasonsInputSchema,
  refusesStale: true,
  responses: { 200: savedDecisionReasonsSchema },
});

export const getReasonFigures = defineRoute({
  ...record,
  method: 'GET',
  path: '/console/decision-reasons/figures',
  summary: 'How often each reason was given, for a round, a programme or all of them',
  query: reasonFiguresQuerySchema,
  responses: { 200: reasonFiguresSchema },
});

export const decisionRoutes = {
  listDecisions,
  recordDecision,
  recordDecisions,
  previewDecisionEmail,
  releaseDecisions,
  sendDecisionEmails,
  askAwardApproval,
  listAwardBoardDecisions,
  linkAwardBoardDecision,
  getDecisionReasons,
  setDecisionReasons,
  getReasonFigures,
  correctFeedback,
  listFeedbackCorrections,
} as const;
