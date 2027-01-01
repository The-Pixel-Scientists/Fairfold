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
//   Reading one, and the download, say who signed in to send it. The list
//   does not, because it is not recorded as a read of anybody.
// - `forms.responses.manage` marks a response as spam with a reason code
//   (`forms.response.marked_spam`), which keeps it out of lists, exports and
//   the warehouse, and undoes that (`forms.response.unmarked_spam`). It also
//   follows a response up: how far staff have got and who has it
//   (`forms.response.followed_up`), and notes (`forms.response_note.added`),
//   which are added and never changed, and go when the response does.
// - The same permission gives a waiting response a place and takes back one
//   somebody gave up (`forms.response.place_changed`). Who waits, and that a
//   form never gives more places than it has, are the database's to keep.
// - A member who reads responses may ask to be emailed about a form's new
//   ones, within minutes or each morning. The email counts them and never
//   holds an answer. The setting is theirs alone.
//
// Code never removes, hides, rejects or scores a response (rule 9): one
// sent without the browser check is shown with that fact, for staff to
// judge.

import { defineRoute, projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { fieldIdSchema, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { memberNameSchema } from '@pixel-scientists/domain/notes';
import { currencies } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { formsMessages as m, says } from './messages.ts';
import { respondentTokenSchema } from './public.ts';
import {
  choice,
  classified,
  cursorSchema,
  followUpStates,
  idSchema,
  paragraphs,
  placeStates,
  responseRoutes,
  timestampSchema,
  type FieldClasses,
} from './schemas.ts';

export const spamReasons = ['automated', 'abusive', 'unrelated', 'duplicate', 'test'] as const;

export type SpamReason = (typeof spamReasons)[number];

/** Which responses a list shows: those not marked as spam, those of them sent without the check, or spam. */
export const responseViews = ['received', 'without_check', 'spam'] as const;

/** Whose responses a list shows. */
export const assignedViews = ['me', 'nobody'] as const;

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
  /** `held` for every response to a form with no limit. */
  place: z.enum(placeStates),
  /** How far staff have got with it, where the form is followed up. */
  followUp: z.enum(followUpStates),
  /** The member who has it; null for nobody. */
  assignedTo: memberNameSchema.nullable(),
  /** When its follow-up last changed; null for one nobody has touched. */
  followedUpAt: timestampSchema.nullable(),
  /** When anything staff may change about it last changed, such as its place. */
  updatedAt: timestampSchema,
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
  place: 'internal',
  followUp: 'internal',
  assignedTo: 'personal',
  followedUpAt: 'internal',
  updatedAt: 'internal',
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

const respondentSchema = classified(
  z.strictObject({ name: z.string().nullable(), email: z.string().nullable() }),
  { name: 'personal', email: 'personal' },
);

/** Who signed in to send it; null for an anonymous response, and where the reader may not be told. */
const respondentShape = { respondent: respondentSchema.nullable() };

/** One response, with the pinned version's definition and the answers staff may see on it. */
export const responseSchema = classified(
  z.strictObject({
    ...summaryShape,
    ...respondentShape,
    definition: formDefinitionSchema,
    answers: projectedAnswersSchemas.staff,
  }),
  { ...summaryClasses, respondent: 'personal', definition: 'internal', answers: 'answers' },
);

export type FormResponse = z.infer<typeof responseSchema>;

const filters = {
  formVersionId: idSchema.optional(),
  submittedFrom: timestampSchema.optional(),
  submittedTo: timestampSchema.optional(),
  route: choice(responseRoutes, m.responseRoute).optional(),
};

/** The newest first, but the waiting list in the order it formed. */
export const responseQuerySchema = z.strictObject({
  ...filters,
  view: choice(responseViews, m.responseView).default('received'),
  followUp: choice(followUpStates, m.followUp).optional(),
  place: choice(placeStates, m.place).optional(),
  /** The caller's own, or those nobody has. */
  assigned: choice(assignedViews, m.assigned).optional(),
  cursor: cursorSchema.optional(),
});

export const responseTotalsQuerySchema = z.strictObject(filters);

const followUpCountsSchema = classified(
  z.strictObject({ new: z.int(), inHand: z.int(), done: z.int() }),
  { new: 'internal', inHand: 'internal', done: 'internal' },
);

/** Where the form's places stand, whatever the filters. */
const placeCountsSchema = classified(
  z.strictObject({ held: z.int(), waiting: z.int(), givenUp: z.int() }),
  { held: 'internal', waiting: 'internal', givenUp: 'internal' },
);

/** Counts of responses matching the filters, never of answers. */
export const responseTotalsSchema = classified(
  z.strictObject({
    received: z.int(),
    signedIn: z.int(),
    anonymous: z.int(),
    sentWithoutCheck: z.int(),
    spam: z.int(),
    /** The form's limit, whatever the filters; null for none. */
    responseLimit: z.int().nullable(),
    /** Null for a form with no limit. */
    places: placeCountsSchema.nullable(),
    /** The received ones by how far staff have got; null where the form is not followed up. */
    followUp: followUpCountsSchema.nullable(),
  }),
  {
    received: 'internal',
    signedIn: 'internal',
    anonymous: 'internal',
    sentWithoutCheck: 'internal',
    spam: 'internal',
    responseLimit: 'internal',
    places: 'internal',
    followUp: 'internal',
  },
);

export type ResponseTotals = z.infer<typeof responseTotalsSchema>;

/** What each point of a trend covers: a day, a week from Monday, or a month. */
export const trendUnits = ['day', 'week', 'month'] as const;

export type TrendUnit = (typeof trendUnits)[number];

/**
 * Responses received over time, spam aside, in the funder's time zone. The
 * unit follows from how long the responses span, so there are never too many
 * points to read, and a point with none is there with 0.
 */
export const responseTrendSchema = classified(
  z.strictObject({
    unit: z.enum(trendUnits),
    points: z.array(
      classified(z.strictObject({ from: z.iso.date(), received: z.int().nonnegative() }), {
        from: 'internal',
        received: 'internal',
      }),
    ),
  }),
  { unit: 'internal', points: 'internal' },
);

export type ResponseTrend = z.infer<typeof responseTrendSchema>;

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

/** The question types a comparison may split responses by: the ones with one answer from a list. */
export const comparedFieldTypes = ['single_choice', 'dropdown', 'yes_no'] as const;

/**
 * The fewest responses a group needs before its answers are compared. Fewer
 * say little about a group, and their figures would come close to showing
 * what one person wrote. Such groups are counted together, never named.
 */
export const MIN_COMPARISON_GROUP = 5;

export const comparisonQuerySchema = z.strictObject({
  ...filters,
  by: fieldIdSchema,
});

const comparisonGroupSchema = classified(
  z.strictObject({
    value: z.string(),
    label: z.string(),
    responses: z.int(),
    /** The other counted questions, in the form's order, over this group's responses. */
    questions: z.array(questionSummarySchema),
  }),
  { value: 'internal', label: 'internal', responses: 'internal', questions: 'internal' },
);

/** The counted questions, split by the answers to one of them. */
export const answerComparisonSchema = classified(
  z.strictObject({
    by: z.strictObject({ fieldId: z.string(), label: z.string() }),
    responses: z.int(),
    more: z.boolean(),
    /** In the form's order, each with at least MIN_COMPARISON_GROUP responses. */
    groups: z.array(comparisonGroupSchema),
    /** Groups too small to show, and the responses in them. */
    heldBack: z.strictObject({ groups: z.int(), responses: z.int() }),
    /** Responses that did not answer the question they are split by. */
    unanswered: z.int(),
  }),
  {
    by: 'internal',
    responses: 'internal',
    more: 'internal',
    groups: 'internal',
    heldBack: 'internal',
    unanswered: 'internal',
  },
);

export type AnswerComparison = z.infer<typeof answerComparisonSchema>;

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
    ...respondentShape,
    answers: projectedAnswersSchemas.staff,
  }),
  { ...summaryClasses, respondent: 'personal', answers: 'answers' },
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

/** Where staff have got to, and who has it. Both are replaced together. */
export const followUpInputSchema = z.strictObject({
  followUp: choice(followUpStates, m.followUp),
  assignedTo: idSchema.nullable(),
});

export type FollowUpInput = z.infer<typeof followUpInputSchema>;

/** Staff give a place, or record that somebody gave theirs up. Nobody is put on the waiting list. */
export const placeInputSchema = z.strictObject({
  place: choice(['held', 'given_up'], m.place),
});

export type PlaceInput = z.infer<typeof placeInputSchema>;

export const noteInputSchema = z.strictObject({
  body: paragraphs(4000).refine((body) => body !== '', says(m.note)),
});

export const responseNoteSchema = classified(
  z.strictObject({
    id: idSchema,
    body: z.string(),
    author: memberNameSchema,
    createdAt: timestampSchema,
  }),
  { id: 'internal', body: 'personal', author: 'personal', createdAt: 'internal' },
);

export type ResponseNote = z.infer<typeof responseNoteSchema>;

const assigneeSchema = classified(memberNameSchema, { membershipId: 'internal', name: 'personal' });

/** The oldest first, with the members a response may be given to. */
export const responseNotesSchema = classified(
  z.strictObject({ notes: z.array(responseNoteSchema), assignable: z.array(assigneeSchema) }),
  { notes: 'personal', assignable: 'personal' },
);

export type ResponseNotes = z.infer<typeof responseNotesSchema>;

/** How often a member hears about a form's new responses. */
export const watchChoices = ['off', 'soon', 'daily'] as const;

export type WatchChoice = (typeof watchChoices)[number];

export const watchInputSchema = z.strictObject({
  howOften: choice(watchChoices, m.howOften),
});

export const watchSchema = classified(
  z.strictObject({
    howOften: z.enum(watchChoices),
    /** When they last chose. Long ago for somebody who is not emailed, so a first choice is checked too. */
    updatedAt: timestampSchema,
  }),
  { howOften: 'internal', updatedAt: 'internal' },
);

export type FormWatch = z.infer<typeof watchSchema>;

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

export const getResponseTrend = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/response-trend',
  summary: "Count a form's responses over time, by day, week or month",
  query: responseTotalsQuerySchema,
  responses: { 200: responseTrendSchema },
});

export const compareAnswers = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/answer-comparison',
  summary: "Count a form's answers split by the answers to one of its questions",
  query: comparisonQuerySchema,
  responses: { 200: answerComparisonSchema },
});

export const getFormWatch = defineRoute({
  ...read,
  ...form,
  method: 'GET',
  path: '/console/forms/:formId/watch',
  summary: "Read how often the caller is emailed about a form's new responses",
  responses: { 200: watchSchema },
});

export const setFormWatch = defineRoute({
  ...read,
  ...form,
  method: 'PUT',
  path: '/console/forms/:formId/watch',
  refusesStale: true,
  summary: "Choose how often the caller is emailed about a form's new responses",
  body: watchInputSchema,
  responses: { 200: watchSchema },
});

export const exportResponses = defineRoute({
  ...read,
  permission: 'forms.responses.export',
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

export const followUpResponse = defineRoute({
  ...manage,
  ...response,
  method: 'PUT',
  path: '/console/form-responses/:responseId/follow-up',
  refusesStale: true,
  summary: 'Record how far staff have got with a response, and who has it',
  body: followUpInputSchema,
  responses: { 200: responseSummarySchema },
});

export const setResponsePlace = defineRoute({
  ...manage,
  ...response,
  method: 'PUT',
  path: '/console/form-responses/:responseId/place',
  refusesStale: true,
  summary: 'Give a response one of its form’s places, or record that it was given up',
  body: placeInputSchema,
  responses: { 200: responseSummarySchema },
});

export const listResponseNotes = defineRoute({
  ...read,
  ...response,
  method: 'GET',
  path: '/console/form-responses/:responseId/notes',
  summary: 'List the notes staff have added to a response, and who it may be given to',
  responses: { 200: responseNotesSchema },
});

export const addResponseNote = defineRoute({
  ...manage,
  ...response,
  method: 'POST',
  idempotent: true,
  path: '/console/form-responses/:responseId/notes',
  summary: 'Add a note to a response, for staff only',
  body: noteInputSchema,
  responses: { 201: responseNoteSchema },
});

const waitingSchema = classified(
  z.strictObject({
    count: z.int(),
    /** The form they are all to, or null where there are none or several. */
    formId: idSchema.nullable(),
    /** The form with the most of them, for somebody who can't open the list of forms; null for none. */
    mostFormId: idSchema.nullable(),
  }),
  { count: 'internal', formId: 'internal', mostFormId: 'internal' },
);

/** What is still to follow up, across every form that is followed up and not archived, and the forms with a place free that somebody is waiting for. */
export const followUpsWaitingSchema = classified(
  z.strictObject({ mine: waitingSchema, nobodys: waitingSchema, places: waitingSchema }),
  { mine: 'internal', nobodys: 'internal', places: 'internal' },
);

export const getFollowUpsWaiting = defineRoute({
  ...read,
  method: 'GET',
  path: '/console/form-follow-ups',
  summary: 'Count the responses still to follow up that you have, and those nobody has',
  responses: { 200: followUpsWaitingSchema },
});

export const consoleResponseRoutes = {
  listResponses,
  getResponseTotals,
  getAnswerSummary,
  getResponseTrend,
  compareAnswers,
  getFormWatch,
  setFormWatch,
  exportResponses,
  getResponse,
  findResponseByReference,
  markResponseSpam,
  unmarkResponseSpam,
  followUpResponse,
  setResponsePlace,
  listResponseNotes,
  addResponseNote,
  getFollowUpsWaiting,
} as const;
