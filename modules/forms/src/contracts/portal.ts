// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Signed-in respondents in the portal (ADR 0004), under
// `forms.responses.submit`. The person is the session's, never a body or URL
// value (rule 6). Forms are reached through `open_form`: one taking
// signed-in answers, published, opened and not archived. One that has
// closed, is full, or has the person's one answer says so when read, and
// refuses a draft or a response with that problem. Responses are
// reached through `own_response`: the caller's own. Anything else answers
// 404, as if it did not exist.
//
// - Each person has at most one draft per form, pinned to the version they
//   started on and keyed by stable field ids. Saving it is the person's own
//   unsaved work and is not audited.
// - Submitting checks the answers with validateAnswers() against the version
//   named, which must be a published version of the form taking signed-in
//   answers, or the form-changed problem answers (public.ts). It writes
//   `forms.response.submitted`, with the subject party id in the audit
//   context (ADR 0027), and removes the draft.
// - A response to a form whose places are taken joins its waiting list, where
//   it has one. A person may give up their place, or stop waiting, and staff
//   give the place to somebody else.
// - A person reads their own responses projected for the respondent, which
//   carry no staff data, spam state or anyone else's answers.

import { defineRoute, projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { answersSchema, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { z } from 'zod';

import { formsMessages as m } from './messages.ts';
import { publicFormProblems } from './public.ts';
import {
  classified,
  cursorSchema,
  formStates,
  idSchema,
  placeStates,
  timestampSchema,
} from './schemas.ts';

/** The answers and the version they answer. */
export const portalAnswersInputSchema = z.strictObject({
  formVersionId: idSchema,
  answers: answersSchema,
  /**
   * When the draft these answers were based on was last saved, or null where
   * there was none. If it has been saved since, the answer is 409 and nothing
   * is written. Left out, the last save wins.
   */
  basedOn: timestampSchema.nullable().optional(),
});

export type PortalAnswersInput = z.infer<typeof portalAnswersInputSchema>;

/** `answered` where the form takes one response from each person and has the caller's. */
export const portalFormStates = [...formStates, 'answered'] as const;

/**
 * The form to answer, with its latest version for signed-in answers. One
 * the caller cannot answer now has no version, description or question.
 */
export const portalFormSchema = classified(
  z.strictObject({
    id: idSchema,
    state: z.enum(portalFormStates),
    title: z.string(),
    description: z.string(),
    closesAt: timestampSchema.nullable(),
    /** The funder's words for a form that has closed or is full. Empty means the page's own. */
    closedMessage: z.string(),
    /** Whether a response sent now waits for a place. */
    waitingList: z.boolean(),
    /** The caller's one response, where the form takes no more than that. */
    responseId: idSchema.nullable(),
    formVersionId: idSchema.nullable(),
    definition: formDefinitionSchema.nullable(),
  }),
  {
    id: 'public',
    state: 'internal',
    title: 'public',
    description: 'public',
    closesAt: 'public',
    closedMessage: 'public',
    waitingList: 'public',
    responseId: 'internal',
    formVersionId: 'public',
    definition: 'public',
  },
);

/** The caller's draft, or no version, no answers and no time when they have not saved one. */
export const portalDraftSchema = classified(
  z.strictObject({
    formVersionId: idSchema.nullable(),
    answers: projectedAnswersSchemas.respondent,
    updatedAt: timestampSchema.nullable(),
  }),
  { formVersionId: 'internal', answers: 'answers', updatedAt: 'internal' },
);

/** Empty text means the page's own thanks. */
export const portalReceiptSchema = classified(
  z.strictObject({
    responseId: idSchema,
    submittedAt: timestampSchema,
    confirmationMessage: z.string(),
    /** `waiting` where the places were taken. */
    place: z.enum(placeStates),
    /** Whether an email saying the response is in is on its way. */
    emailed: z.boolean(),
  }),
  {
    responseId: 'internal',
    submittedAt: 'internal',
    confirmationMessage: 'public',
    place: 'internal',
    emailed: 'internal',
  },
);

const summaryShape = {
  id: idSchema,
  formId: idSchema,
  formTitle: z.string(),
  submittedAt: timestampSchema,
  /** Null where the form has no limit on its places. */
  place: z.enum(placeStates).nullable(),
};

const summaryClasses = {
  id: 'internal',
  formId: 'internal',
  formTitle: 'public',
  submittedAt: 'internal',
  place: 'internal',
} as const;

/** The newest first. */
export const myResponsePageSchema = classified(
  z.strictObject({
    responses: z.array(classified(z.strictObject(summaryShape), summaryClasses)),
    nextCursor: cursorSchema.nullable(),
  }),
  { responses: 'internal', nextCursor: 'internal' },
);

/** One of the caller's responses, with its pinned version and their answers as they may see them. */
export const myResponseSchema = classified(
  z.strictObject({
    ...summaryShape,
    formVersionId: idSchema,
    definition: formDefinitionSchema,
    answers: projectedAnswersSchemas.respondent,
  }),
  { ...summaryClasses, formVersionId: 'internal', definition: 'public', answers: 'answers' },
);

/** Why a form takes no draft or response from the caller now, besides the form-changed problem. */
export const portalFormProblems = {
  closed: publicFormProblems.formClosed,
  full: publicFormProblems.formFull,
  answered: {
    type: '/problems/form-answered',
    status: 409,
    title: m.formAnsweredTitle,
    detail: m.formAnswered,
  },
} as const;

const submit = {
  audience: 'portal',
  module: 'forms',
  permission: 'forms.responses.submit',
} as const;

const openForm = {
  ...submit,
  scope: 'open_form',
  params: z.strictObject({ formId: idSchema }),
} as const;

const mine = { ...submit, scope: 'own_response' } as const;

export const getPortalForm = defineRoute({
  ...openForm,
  method: 'GET',
  path: '/portal/forms/:formId',
  summary: 'Read a form people sign in to answer, or why the caller cannot answer it now',
  responses: { 200: portalFormSchema },
});

export const getMyFormDraft = defineRoute({
  ...openForm,
  method: 'GET',
  path: '/portal/forms/:formId/draft',
  summary: "Read the caller's saved answers to a form",
  responses: { 200: portalDraftSchema },
});

export const saveMyFormDraft = defineRoute({
  ...openForm,
  method: 'PUT',
  path: '/portal/forms/:formId/draft',
  summary: "Replace the caller's saved answers to a form",
  body: portalAnswersInputSchema,
  responses: { 200: portalDraftSchema },
});

export const submitMyResponse = defineRoute({
  ...openForm,
  method: 'POST',
  idempotent: true,
  path: '/portal/forms/:formId/responses',
  summary: "Send the caller's response to a form, checked against the version answered",
  body: portalAnswersInputSchema,
  responses: { 201: portalReceiptSchema },
});

export const listMyResponses = defineRoute({
  ...mine,
  method: 'GET',
  path: '/portal/form-responses',
  summary: "List the caller's responses, the newest first, a page at a time",
  query: z.strictObject({ cursor: cursorSchema.optional() }),
  responses: { 200: myResponsePageSchema },
});

export const getMyResponse = defineRoute({
  ...mine,
  params: z.strictObject({ responseId: idSchema }),
  method: 'GET',
  path: '/portal/form-responses/:responseId',
  summary: "Read one of the caller's responses with their answers",
  responses: { 200: myResponseSchema },
});

export const giveUpMyPlace = defineRoute({
  ...mine,
  params: z.strictObject({ responseId: idSchema }),
  method: 'POST',
  path: '/portal/form-responses/:responseId/given-up-place',
  summary: "Give up the place one of the caller's responses holds or waits for",
  responses: { 200: myResponseSchema },
});

export const portalFormRoutes = {
  getPortalForm,
  getMyFormDraft,
  saveMyFormDraft,
  submitMyResponse,
  listMyResponses,
  getMyResponse,
  giveUpMyPlace,
} as const;

/** Where a signed-in person answers a form, inside the funder's portal address. */
export const SIGNED_IN_FORM_PATH = '/your-forms/:formId';

/** Where a person reads one of their own responses, inside the funder's portal address. */
export const MY_RESPONSE_PATH = '/form-responses/:responseId';

export function myResponsePath(responseId: string): string {
  return MY_RESPONSE_PATH.replace(':responseId', encodeURIComponent(responseId));
}

/** The address of a form for people who sign in, as an email links to it after the funder's slug. */
export function signedInFormPath(formId: string): string {
  return SIGNED_IN_FORM_PATH.replace(':formId', encodeURIComponent(formId));
}
