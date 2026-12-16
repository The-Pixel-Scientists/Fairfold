// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Responses, for staff in the console (ADR 0004, ADR 0032, ADR 0036).
// Answers come only through the staff projection of the version the
// response pinned (rule 7), so aggregate-only answers, which are all the
// special category ones, never reach staff; the totals route counts
// responses, never answers. No response carries the respondent token, its
// hash, the idempotency key, the proof or anything about the client.
//
// - `forms.responses.read` lists responses and counts them, reads one
//   (`forms.response.viewed`, a sensitive read), and finds one by the
//   reference its respondent quotes, sent in the body so it never reaches a
//   URL or access log (`forms.response.viewed` again). The subject party id
//   of a signed-in respondent travels in the audit context (ADR 0027).
// - `forms.responses.manage` marks a response as spam with a reason code
//   (`forms.response.marked_spam`), which keeps it out of lists, exports and
//   the warehouse, and undoes that (`forms.response.unmarked_spam`).
//
// Code never removes, hides, rejects or scores a response (rule 9): one
// sent without the browser check is shown with that fact, for staff to
// judge.

import { defineRoute, projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { currencies } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { formsMessages as m, says } from './messages.ts';
import { respondentTokenSchema } from './public.ts';
import {
  choice,
  classified,
  cursorSchema,
  idSchema,
  responseRoutes,
  timestampSchema,
  type FieldClasses,
} from './schemas.ts';

export const spamReasons = ['automated', 'abusive', 'unrelated', 'duplicate', 'test'] as const;

export type SpamReason = (typeof spamReasons)[number];

/** Which responses a list shows: those not marked as spam, those of them sent without the check, or spam. */
export const responseViews = ['received', 'without_check', 'spam'] as const;

const summaryShape = {
  id: idSchema,
  formId: idSchema,
  formVersionId: idSchema,
  version: z.int(),
  route: z.enum(responseRoutes),
  /** The signed-in respondent's person record; null for an anonymous response, which links to none. */
  personId: idSchema.nullable(),
  submittedAt: timestampSchema,
  /** An anonymous response sent with no proof, when the browser check did not finish in time. */
  sentWithoutCheck: z.boolean(),
  spamReason: z.enum(spamReasons).nullable(),
};

const summarySchema = z.strictObject(summaryShape);

const summaryClasses = {
  id: 'internal',
  formId: 'internal',
  formVersionId: 'internal',
  version: 'internal',
  route: 'internal',
  personId: 'personal',
  submittedAt: 'internal',
  sentWithoutCheck: 'internal',
  spamReason: 'internal',
} as const satisfies FieldClasses<typeof summarySchema>;

export const responseSummarySchema = classified(summarySchema, summaryClasses);

export type ResponseSummary = z.infer<typeof responseSummarySchema>;

export const responsePageSchema = classified(
  z.strictObject({
    responses: z.array(responseSummarySchema),
    nextCursor: cursorSchema.nullable(),
  }),
  { responses: 'personal', nextCursor: 'internal' },
);

/** One response, with the pinned version's definition and the answers staff may see on it. */
export const responseSchema = classified(
  z.strictObject({
    ...summaryShape,
    definition: formDefinitionSchema,
    answers: projectedAnswersSchemas.staff,
  }),
  { ...summaryClasses, definition: 'internal', answers: 'answers' },
);

export type FormResponse = z.infer<typeof responseSchema>;

const filters = {
  formVersionId: idSchema.optional(),
  submittedFrom: timestampSchema.optional(),
  submittedTo: timestampSchema.optional(),
  route: choice(responseRoutes, m.responseRoute).optional(),
};

/** The newest first. */
export const responseQuerySchema = z.strictObject({
  ...filters,
  view: choice(responseViews, m.responseView).default('received'),
  cursor: cursorSchema.optional(),
});

export const responseTotalsQuerySchema = z.strictObject(filters);

/** Counts of responses matching the filters, never of answers. */
export const responseTotalsSchema = classified(
  z.strictObject({
    received: z.int(),
    signedIn: z.int(),
    anonymous: z.int(),
    sentWithoutCheck: z.int(),
    spam: z.int(),
  }),
  {
    received: 'internal',
    signedIn: 'internal',
    anonymous: 'internal',
    sentWithoutCheck: 'internal',
    spam: 'internal',
  },
);

/** The most responses one answer summary or one download reads, the newest first. */
export const MAX_SUMMARY_RESPONSES = 5000;

/** The question types whose answers are counted or summed. */
export const chartedFieldTypes = [
  'single_choice',
  'dropdown',
  'multiple_choice',
  'yes_no',
  'number',
  'currency',
] as const;

export type ChartedFieldType = (typeof chartedFieldTypes)[number];

const optionCountSchema = classified(
  z.strictObject({ value: z.string(), label: z.string(), count: z.int() }),
  { value: 'internal', label: 'internal', count: 'internal' },
);

const numberStatsSchema = classified(
  z.strictObject({
    min: z.number(),
    max: z.number(),
    mean: z.number(),
    median: z.number(),
    total: z.number(),
  }),
  { min: 'internal', max: 'internal', mean: 'internal', median: 'internal', total: 'internal' },
);

/** One question's answers, counted: by option for a choice, or summed for a number or an amount. */
export const questionSummarySchema = classified(
  z.strictObject({
    fieldId: z.string(),
    /** As the newest version asking it words it. */
    label: z.string(),
    type: z.enum(chartedFieldTypes),
    /** Responses that answered it. */
    answered: z.int(),
    /** For a choice or yes or no: each option with how many chose it, in the form's order. */
    options: z.array(optionCountSchema),
    /** For a number or an amount (in minor units): null when nobody answered it. */
    numbers: numberStatsSchema.nullable(),
    /** For an amount: the currency counted. Answers in another currency are left out. */
    currency: z.enum(currencies).nullable(),
  }),
  {
    fieldId: 'internal',
    label: 'internal',
    type: 'internal',
    answered: 'internal',
    options: 'internal',
    numbers: 'internal',
    currency: 'internal',
  },
);

export type QuestionSummary = z.infer<typeof questionSummarySchema>;

/**
 * The answers staff may read, counted per question over the responses that
 * match the filters and are not marked as spam. Aggregate-only questions are
 * never here: their counts go through the disclosure control in reports.
 */
export const answerSummarySchema = classified(
  z.strictObject({
    responses: z.int(),
    /** True when more responses matched than one summary reads. */
    more: z.boolean(),
    questions: z.array(questionSummarySchema),
  }),
  { responses: 'internal', more: 'internal', questions: 'internal' },
);

export type AnswerSummary = z.infer<typeof answerSummarySchema>;

/** A column of the download: a question staff may read, as the newest version asking it words it. */
const exportFieldSchema = classified(
  z.strictObject({
    fieldId: z.string(),
    label: z.string(),
    type: z.string(),
    /** A choice's options, so a download shows each answer's words. */
    options: z.array(z.strictObject({ value: z.string(), label: z.string() })),
  }),
  { fieldId: 'internal', label: 'internal', type: 'internal', options: 'internal' },
);

const exportRowSchema = classified(
  z.strictObject({
    ...summaryShape,
    answers: projectedAnswersSchemas.staff,
  }),
  { ...summaryClasses, answers: 'answers' },
);

/** Responses with the answers staff may read, for a spreadsheet. */
export const responseExportSchema = classified(
  z.strictObject({
    fields: z.array(exportFieldSchema),
    responses: z.array(exportRowSchema),
    more: z.boolean(),
  }),
  { fields: 'internal', responses: 'personal', more: 'internal' },
);

export type ResponseExport = z.infer<typeof responseExportSchema>;

export const spamInputSchema = z.strictObject({
  reason: choice(spamReasons, m.spamReason),
});

export const referenceInputSchema = z.strictObject({
  reference: z
    .string()
    .refine((value) => respondentTokenSchema.safeParse(value).success, {
      ...says(m.reference),
      abort: true,
    })
    .pipe(respondentTokenSchema),
});

const read = {
  audience: 'console',
  module: 'forms',
  scope: 'tenant',
  permission: 'forms.responses.read',
} as const;

const manage = { ...read, permission: 'forms.responses.manage' } as const;
const response = { params: z.strictObject({ responseId: idSchema }) } as const;
const form = { params: z.strictObject({ formId: idSchema }) } as const;

export const listResponses = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/responses',
  outside: { carries: 'personal', tool: 'list_responses' },
  summary: "List a form's responses, the newest first, a page at a time",
  query: responseQuerySchema,
  responses: { 200: responsePageSchema },
});

export const getResponseTotals = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/response-totals',
  outside: { carries: 'internal', tool: 'read_response_totals' },
  summary: "Count a form's responses, never their answers",
  query: responseTotalsQuerySchema,
  responses: { 200: responseTotalsSchema },
});

export const getAnswerSummary = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/answer-summary',
  outside: { carries: 'internal', tool: 'read_answer_summary' },
  summary: "Count the answers to a form's choice and number questions that staff may read",
  query: responseTotalsQuerySchema,
  responses: { 200: answerSummarySchema },
});

export const exportResponses = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/response-export',
  summary:
    "Read a form's responses with the answers staff may see, for a download, recorded as a sensitive read",
  query: responseTotalsQuerySchema,
  responses: { 200: responseExportSchema },
});

export const getResponse = defineRoute({
  ...read,
  ...response,
  method: 'GET',
  path: '/console/form-responses/:responseId',
  summary: 'Read a response with the answers staff may see, recorded as a sensitive read',
  responses: { 200: responseSchema },
});

export const findResponseByReference = defineRoute({
  ...read,
  method: 'POST',
  path: '/console/form-responses/lookup',
  summary: "Find an anonymous response by its respondent's reference, recorded as a sensitive read",
  body: referenceInputSchema,
  responses: { 200: responseSchema },
});

export const markResponseSpam = defineRoute({
  ...manage,
  ...response,
  method: 'POST',
  path: '/console/form-responses/:responseId/spam',
  summary: 'Mark a response as spam, with the reason',
  body: spamInputSchema,
  responses: { 200: responseSummarySchema },
});

export const unmarkResponseSpam = defineRoute({
  ...manage,
  ...response,
  method: 'POST',
  path: '/console/form-responses/:responseId/not-spam',
  summary: 'Undo marking a response as spam',
  responses: { 200: responseSummarySchema },
});

export const consoleResponseRoutes = {
  listResponses,
  getResponseTotals,
  getAnswerSummary,
  exportResponses,
  getResponse,
  findResponseByReference,
  markResponseSpam,
  unmarkResponseSpam,
} as const;
