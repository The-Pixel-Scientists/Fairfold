// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Moves of money between two budgets. One member asks and gives a reason,
// others approve under the organisation's own rules (ADR 0038), and the
// budgets change when the last approval lands. Whoever asked can never
// approve their own.

import { idSchema } from '@pixel-scientists/domain';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { defineWorkflow, rejectionReasons } from '@pixel-scientists/domain/workflow';
import { z } from 'zod';

import { fundsMessages, says } from './messages.ts';
import { amount, choice, pageSchema, paragraphs, timestampSchema } from './schemas.ts';

export const MOVE_WORKFLOW = 'funds.budget_move';
export const MOVE_STEP = 'approve_move';

export const budgetMoveWorkflow = defineWorkflow({
  key: MOVE_WORKFLOW,
  version: 1,
  sensitiveRead: false,
  states: [
    { id: 'requested', label: 'Waiting for approval' },
    { id: 'approved', label: 'Approved', terminal: true },
  ],
  initial: 'requested',
  transitions: [
    {
      from: 'requested',
      to: 'approved',
      label: 'Approve move',
      permission: 'funds.moves.approve',
      approval: MOVE_STEP,
    },
  ],
  approvalSteps: [
    {
      id: MOVE_STEP,
      label: 'Approve a move between budgets',
      approveLabel: 'Approve move',
      rejectLabel: 'Reject move',
      permission: 'funds.moves.approve',
      approvers: 1,
      movesMoney: true,
    },
  ],
});

export const fundsWorkflows = [budgetMoveWorkflow] as const;

/** What an approver should know before they decide. */
export const moveWarnings = ['from_bound', 'leaves_short'] as const;

export type MoveWarning = (typeof moveWarnings)[number];

export const moveWarningLabels: Readonly<Record<MoveWarning, string>> = {
  from_bound:
    'This takes money from a restricted or endowment fund. It can only be spent as the donor asked, so check that they, or the law, allow it.',
  leaves_short: 'This leaves less in the budget than is already spent and promised from it.',
};

export const moveStatuses = ['requested', 'applied', 'rejected', 'withdrawn'] as const;

export type MoveStatus = (typeof moveStatuses)[number];

export const moveStatusLabels: Readonly<Record<MoveStatus, string>> = {
  requested: 'Waiting for approval',
  applied: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};

export const MOVES_PAGE_SIZE = 25;

export const moveInputSchema = z
  .strictObject({
    fromFundId: idSchema,
    fromPeriodId: idSchema,
    toFundId: idSchema,
    toPeriodId: idSchema,
    amountMinor: amount(fundsMessages.amount),
    reason: paragraphs(2000).refine((value) => value !== '', says(fundsMessages.moveReason)),
  })
  .refine((move) => move.fromFundId !== move.toFundId || move.fromPeriodId !== move.toPeriodId, {
    ...says(fundsMessages.moveSame),
    path: ['toFundId'],
  });

export type MoveInput = z.infer<typeof moveInputSchema>;

const side = z.object({
  fundId: idSchema,
  fundName: z.string(),
  periodId: idSchema,
  periodName: z.string(),
});

export const moveSchema = z.object({
  id: idSchema,
  from: side,
  to: side,
  amountMinor: z.int(),
  currency: currencySchema,
  reason: z.string(),
  /** What was found when it was asked for. */
  warnings: z.array(z.enum(moveWarnings)),
  /** What is found today, for one move that is waiting. Null for any other, and in a list. */
  now: z
    .object({
      warnings: z.array(z.enum(moveWarnings)),
      /** What the budget it leaves would have free after it. Below nothing when it is short. */
      freeAfterMinor: z.int(),
      /** Something is found today that was not when it was asked for. */
      worse: z.boolean(),
    })
    .nullable()
    .default(null),
  status: z.enum(moveStatuses),
  approval: z.object({
    approvals: z.int(),
    requiredApprovals: z.int(),
    /** Whether the member asking may approve or reject it now. */
    canDecide: z.boolean(),
    /** Whether the member asking made it, and may withdraw it. */
    canWithdraw: z.boolean(),
  }),
  requestedBy: z.string().nullable(),
  createdAt: timestampSchema,
  settledBy: z.string().nullable(),
  settledAt: timestampSchema.nullable(),
});

export type Move = z.infer<typeof moveSchema>;

export const moveQuerySchema = z.strictObject({
  status: z.enum(moveStatuses).optional(),
  fund: idSchema.optional(),
  page: pageSchema,
});

export type MoveQuery = z.input<typeof moveQuerySchema>;

/** Newest first. */
export const moveListSchema = z.object({
  moves: z.array(moveSchema),
  total: z.int(),
  page: z.int(),
  pageSize: z.int(),
});

export type MoveList = z.infer<typeof moveListSchema>;

/** `confirmed` goes with an approval of a move that has become worse since it was asked for. */
export const approveMoveQuerySchema = z.strictObject({ confirmed: z.literal('yes').optional() });

export const rejectMoveSchema = z.strictObject({
  reasonCode: choice(rejectionReasons, fundsMessages.rejection),
});
