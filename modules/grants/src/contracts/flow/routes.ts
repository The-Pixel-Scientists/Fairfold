// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The flow designer's routes and a submission's flow: where it may go next,
// and the move waiting for sign-off, with routes to decide, withdraw or
// complete it. A move needing sign-off is asked for through the bulk move
// route, which answers how many moved and how many now wait.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { defineWorkflow, rejectionSchema } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import { flowOptionsSchema, flowSchema, roundFlowSchema, submissionFlowSchema } from './flow.ts';

export const STAGE_MOVE_WORKFLOW = 'grants.stage_move';
export const STAGE_MOVE_STEP = 'approve_move';

/**
 * A move between stages along a path that needs sign-off (ADR 0038). One
 * approver as shipped, besides whoever asked, who never signs off their own
 * move. An organisation may ask for more under Settings, Approvals. Who may
 * sign off is a permission, which an organisation gives to the roles it
 * chooses.
 */
export const stageMoveWorkflow = defineWorkflow({
  key: STAGE_MOVE_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'requested', label: 'Waiting for sign-off' },
    { id: 'approved', label: 'Signed off', terminal: true },
  ],
  initial: 'requested',
  transitions: [
    {
      from: 'requested',
      to: 'approved',
      label: 'Sign off the move',
      permission: 'grants.stage_moves.approve',
      approval: STAGE_MOVE_STEP,
    },
  ],
  approvalSteps: [
    {
      id: STAGE_MOVE_STEP,
      label: 'Sign off moving an application to a stage',
      approveLabel: 'Sign off the move',
      rejectLabel: 'Turn down the move',
      permission: 'grants.stage_moves.approve',
      approvers: 1,
      movesMoney: false,
    },
  ],
});

const manage = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.programmes.manage',
  scope: 'tenant',
} as const;
const round = { params: z.strictObject({ roundId: idSchema }) } as const;
const read = { ...manage, permission: 'grants.applications.read' } as const;
const submission = { params: z.strictObject({ submissionId: idSchema }) } as const;
const move = { params: z.strictObject({ submissionId: idSchema, moveId: idSchema }) } as const;
const responses = { 200: submissionFlowSchema } as const;

export const getRoundFlow = defineRoute({
  ...manage,
  ...round,
  method: 'GET',
  path: '/console/rounds/:roundId/flow',
  summary: "Read a round's flow: arrival rules, paths between stages and actions on arrival",
  responses: { 200: roundFlowSchema },
});

export const setRoundFlow = defineRoute({
  ...manage,
  ...round,
  method: 'PUT',
  refusesStale: true,
  path: '/console/rounds/:roundId/flow',
  summary: "Replace a round's flow, or clear it so applications move freely",
  body: z.strictObject({ flow: flowSchema.nullable() }),
  responses: { 200: roundFlowSchema },
});

export const getFlowOptions = defineRoute({
  ...manage,
  ...round,
  method: 'GET',
  path: '/console/rounds/:roundId/flow-options',
  summary: 'List the questions, fields, members, teams and labels a flow can use',
  responses: { 200: flowOptionsSchema },
});

export const getSubmissionFlow = defineRoute({
  ...read,
  ...submission,
  method: 'GET',
  path: '/console/submissions/:submissionId/flow',
  summary: 'Read where a submission may move next, and any move waiting for sign-off',
  responses,
});

const approve = { ...manage, permission: 'grants.stage_moves.approve', stepUp: true } as const;

export const approveStageMove = defineRoute({
  ...approve,
  ...move,
  method: 'POST',
  path: '/console/submissions/:submissionId/stage-moves/:moveId/approve',
  summary: 'Sign off a move someone else asked for, and make it once signed off',
  responses,
});

export const rejectStageMove = defineRoute({
  ...approve,
  ...move,
  method: 'POST',
  path: '/console/submissions/:submissionId/stage-moves/:moveId/reject',
  summary: 'Turn down a move someone else asked for',
  body: rejectionSchema,
  responses,
});

const triage = { ...manage, permission: 'grants.applications.triage' } as const;

export const withdrawStageMove = defineRoute({
  ...triage,
  ...move,
  method: 'POST',
  path: '/console/submissions/:submissionId/stage-moves/:moveId/withdraw',
  summary: 'Withdraw a move you asked for that is still waiting for sign-off',
  responses,
});

export const completeStageMove = defineRoute({
  ...triage,
  ...move,
  method: 'POST',
  path: '/console/submissions/:submissionId/stage-moves/:moveId/complete',
  summary: 'Make a move signed off from the approvals inbox',
  responses,
});

export const flowRoutes = {
  getRoundFlow,
  setRoundFlow,
  getFlowOptions,
  getSubmissionFlow,
  approveStageMove,
  rejectStageMove,
  withdrawStageMove,
  completeStageMove,
} as const;
