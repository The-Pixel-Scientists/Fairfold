// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A grantee asking to change their grant from the portal (#242, migration
// 0381). From Your grant, the applicant, or a colleague they let submit, asks
// for more time, to move money between budget lines, for a different award
// or for another change, says what and why, and proposes a date or an amount
// where the kind has one. The ask goes onto the grant's messages, and staff
// see it on the grant in the console. Staff answer it with a reply the
// grantee reads: accepted, usually by making a variation of the award, which
// goes through the organisation's approval as any variation does, or
// declined. The grantee may withdraw an ask staff have not answered. One ask
// of each kind waits at a time, and only while the award is released and not
// closed.
//
// Each change records a `grants.application.*` audit event with ids, kinds
// and states, never the words of an ask or reply.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute } from '@pixel-scientists/domain/api';
import { currencySchema } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { MAX_AMOUNT_MINOR } from '../programme/inputs.ts';

/** The kinds of change a grantee asks for, with the words the portal and console show. */
export const variationRequestKinds = {
  time: { label: 'More time', about: 'Finish the work later than planned.' },
  budget: {
    label: 'Move money between budget lines',
    about: 'Spend the same award differently.',
  },
  amount: { label: 'A different award', about: 'Ask for more, or say you need less.' },
  other: { label: 'Something else', about: 'Any other change to what was agreed.' },
} as const;

export type VariationRequestKind = keyof typeof variationRequestKinds;

export const variationRequestKindSchema = z.enum(
  Object.keys(variationRequestKinds) as [VariationRequestKind, ...VariationRequestKind[]],
);

export const variationRequestStates = {
  waiting: 'Waiting for the funder',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
} as const;

export type VariationRequestState = keyof typeof variationRequestStates;

const stateSchema = z.enum(
  Object.keys(variationRequestStates) as [VariationRequestState, ...VariationRequestState[]],
);

export const variationRequestMessages = {
  details: 'Say what you want to change and why.',
  detailsTooLong: 'Keep this to 4,000 characters or fewer.',
  reply: 'Write a reply the grantee will read.',
  replyTooLong: 'Keep the reply to 2,000 characters or fewer.',
  endOn: 'Enter the date you would now finish by.',
  amount: 'Enter the award you are asking for.',
  hidden: 'Remove hidden characters.',
  waiting:
    'You have already asked for this kind of change. Wait for the funder to answer, or withdraw that ask first.',
  notOpen:
    'This grant cannot take an ask to change it: it has no released award yet, or it is closed.',
  gone: 'That ask is no longer waiting. Reload the page.',
  variationGone: 'That variation is not on this grant. Choose another, or none.',
} as const;

const HIDDEN_IN_TEXT = /(?!\n)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

const writing = (max: number, empty: string, tooLong: string) =>
  z
    .string()
    .trim()
    .refine((value) => value !== '', { error: empty, abort: true })
    .refine((value) => value.length <= max, { error: tooLong, abort: true })
    .refine((value) => !HIDDEN_IN_TEXT.test(value), {
      error: variationRequestMessages.hidden,
    });

export const variationRequestInputSchema = z
  .strictObject({
    kind: variationRequestKindSchema,
    details: writing(
      4000,
      variationRequestMessages.details,
      variationRequestMessages.detailsTooLong,
    ),
    /** For more time: the date the grantee would now finish by. */
    proposedEndOn: z.iso.date({ error: variationRequestMessages.endOn }).nullable().default(null),
    /** For a different award: the award asked for, in minor units of the award's currency. */
    proposedAwardMinor: z
      .int({ error: variationRequestMessages.amount })
      .min(1, variationRequestMessages.amount)
      .max(MAX_AMOUNT_MINOR, variationRequestMessages.amount)
      .nullable()
      .default(null),
  })
  .superRefine((input, ctx) => {
    if (input.kind === 'time' && input.proposedEndOn === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedEndOn'],
        message: variationRequestMessages.endOn,
      });
    }
    if (input.kind !== 'time' && input.proposedEndOn !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedEndOn'],
        message: variationRequestMessages.endOn,
      });
    }
    if (input.kind !== 'amount' && input.proposedAwardMinor !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['proposedAwardMinor'],
        message: variationRequestMessages.amount,
      });
    }
  });

export type VariationRequestInput = z.input<typeof variationRequestInputSchema>;

/** An ask, as the grantee and staff both read it. */
export const variationRequestSchema = z.object({
  id: idSchema,
  kind: variationRequestKindSchema,
  state: stateSchema,
  details: z.string(),
  proposedEndOn: z.iso.date().nullable(),
  proposedAwardMinor: z.int().nullable(),
  /** Who asked: a name for staff; for the grantee, null where it was the caller. */
  by: z.string().nullable(),
  requestedAt: z.iso.datetime(),
  /** The funder's answer, once there is one. */
  reply: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  /** The variation of the award made from it, for staff; always null for the grantee. */
  variationId: idSchema.nullable(),
});

export type VariationRequest = z.infer<typeof variationRequestSchema>;

export const variationRequestListSchema = z.object({
  /** Whether a new ask can be made now: a released award that is not closed. */
  open: z.boolean(),
  /** Whether the caller may ask (the applicant or a colleague who may submit); staff see true. */
  mayAsk: z.boolean(),
  /** The award now and its currency, for the amount field; null with no released award. */
  award: z.object({ amountMinor: z.int(), currency: currencySchema }).nullable(),
  requests: z.array(variationRequestSchema),
});

export type VariationRequestList = z.infer<typeof variationRequestListSchema>;

export const answerVariationRequestSchema = z.strictObject({
  outcome: z.enum(['accepted', 'declined']),
  reply: writing(2000, variationRequestMessages.reply, variationRequestMessages.replyTooLong),
  /** The variation of the award made from it, if staff made one. */
  variationId: idSchema.nullable().default(null),
});

export type AnswerVariationRequest = z.input<typeof answerVariationRequestSchema>;

/** An ask waiting for staff, across the funder's grants. */
export const variationRequestQueueSchema = z.object({
  requests: z.array(
    z.object({
      id: idSchema,
      submissionId: idSchema,
      grant: z.string(),
      kind: variationRequestKindSchema,
      requestedAt: z.iso.datetime(),
    }),
  ),
});

export type VariationRequestQueue = z.infer<typeof variationRequestQueueSchema>;

const apply = {
  audience: 'portal',
  module: 'grants',
  permission: 'grants.applications.apply',
  scope: 'own_application',
} as const;

const mine = z.strictObject({ applicationId: idSchema });

export const listApplicantVariationRequests = defineRoute({
  ...apply,
  method: 'GET',
  path: '/portal/applications/:applicationId/variation-requests',
  summary: "List a grant's asks to change it, and whether the caller may ask",
  params: mine,
  responses: { 200: variationRequestListSchema },
});

export const askForVariation = defineRoute({
  ...apply,
  method: 'POST',
  idempotent: true,
  path: '/portal/applications/:applicationId/variation-requests',
  summary: 'Ask the funder to change a grant: more time, moving money, the award or another change',
  params: mine,
  body: variationRequestInputSchema,
  responses: { 200: variationRequestListSchema },
});

export const withdrawVariationRequest = defineRoute({
  ...apply,
  method: 'DELETE',
  path: '/portal/applications/:applicationId/variation-requests/:requestId',
  summary: 'Withdraw an ask to change a grant that the funder has not answered',
  params: z.strictObject({ applicationId: idSchema, requestId: idSchema }),
  responses: { 200: variationRequestListSchema },
});

const read = {
  audience: 'console',
  module: 'grants',
  permission: 'grants.applications.read',
  scope: 'tenant',
} as const;

export const listVariationRequests = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/submissions/:submissionId/variation-requests',
  summary: "List a grant's asks from the grantee to change it",
  params: z.strictObject({ submissionId: idSchema }),
  responses: { 200: variationRequestListSchema },
});

export const answerVariationRequest = defineRoute({
  ...read,
  permission: 'grants.decisions.record',
  method: 'POST',
  path: '/console/submissions/:submissionId/variation-requests/:requestId',
  summary: "Accept or decline a grantee's ask to change their grant, with a reply they read",
  params: z.strictObject({ submissionId: idSchema, requestId: idSchema }),
  body: answerVariationRequestSchema,
  responses: { 200: variationRequestListSchema },
});

export const listWaitingVariationRequests = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/variation-requests',
  summary: "List grantees' asks to change their grants that wait for an answer",
  responses: { 200: variationRequestQueueSchema },
});

export const variationRequestRoutes = {
  listApplicantVariationRequests,
  askForVariation,
  withdrawVariationRequest,
  listVariationRequests,
  answerVariationRequest,
  listWaitingVariationRequests,
};
