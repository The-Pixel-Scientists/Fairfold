// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A candidate's own side, on the portal, under one permission through
// `own_person`: applying, where they stand, the files they were asked for,
// an interview time, an offer, and the equality questions. They never see a
// score, a comment, a note, why staff chose as they did, or anyone else.
//
// Equality answers follow ADR 0032: apart from the application, under their
// own consent, answered once with a PUT that is never an idempotent POST, and
// deleted when withdrawn. Nothing here tells staff whether anyone answered.

import { idSchema } from '@pixel-scientists/domain';
import { defineRoute, projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { fileTypes, MAX_FILE_BYTES } from '@pixel-scientists/domain/files';
import { answersSchema, formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { z } from 'zod';

import { documentSchema, MAX_MESSAGE, offerSchema } from './candidates.ts';
import { peopleMessages, says } from './messages.ts';
import { namedRefereeSchema, nameRefereeSchema } from './references.ts';
import { choice, daySchema, namedSchema, paragraphs, timestampSchema } from './schemas.ts';
import { stageKinds } from './settings.ts';

/** The most files one application holds. */
export const MAX_FILES = 10;

/** What a job asks someone for before they apply. */
export const jobApplyStateSchema = z.object({
  id: idSchema,
  title: z.string(),
  /** The form to answer first, or null to send a message. */
  formId: idSchema.nullable(),
  /** Whether they have answered it with answers no application has used. */
  answered: z.boolean(),
  /** Their open application for the job, if they have one. */
  applicationId: idSchema.nullable(),
  heard: z.array(namedSchema),
  /** Whether the people shortlisting are not told who anyone is, so a message must not say. */
  blind: z.boolean(),
  documents: z.array(z.object({ name: z.string(), required: z.boolean() })),
  /** How many referees they are asked to name once they have applied. */
  refereesWanted: z.int(),
});

export type JobApplyState = z.infer<typeof jobApplyStateSchema>;

export const jobApplyInputSchema = z.strictObject({
  message: paragraphs(MAX_MESSAGE),
  heardId: idSchema.nullable(),
});

export type JobApplyInput = z.infer<typeof jobApplyInputSchema>;

export const myApplicationSummarySchema = z.object({
  id: idSchema,
  job: z.string(),
  kind: z.enum(stageKinds),
  /** The stage's words to candidates, or its name. */
  standing: z.string(),
  appliedAt: timestampSchema,
  ended: z.boolean(),
  /** What is waiting for them: files to add, referees to name, a time to choose, an offer to answer. */
  toDo: z.array(z.enum(['documents', 'referees', 'interview', 'offer'])),
});

export type MyApplicationSummary = z.infer<typeof myApplicationSummarySchema>;

export const myApplicationsSchema = z.object({
  applications: z.array(myApplicationSummarySchema),
});

export type MyApplications = z.infer<typeof myApplicationsSchema>;

const mySlotSchema = z.object({
  id: idSchema,
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  place: z.string(),
});

export type MySlot = z.infer<typeof mySlotSchema>;

export const myApplicationSchema = z.object({
  ...myApplicationSummarySchema.shape,
  timeZone: z.string(),
  message: z.string(),
  documents: z.array(documentSchema),
  documentsWanted: z.array(
    z.object({ id: idSchema, name: z.string(), required: z.boolean(), sent: z.boolean() }),
  ),
  /** Whether files may still be added and removed. */
  documentsOpen: z.boolean(),
  /** How many referees the job asks for, and who they have named so far. */
  refereesWanted: z.int(),
  referees: z.array(
    namedRefereeSchema.extend({
      /** Whether we have written to them, which is when they can no longer be taken out. */
      asked: z.boolean(),
    }),
  ),
  /** Their interview, and the times still free. */
  interview: mySlotSchema.nullable(),
  slots: z.array(mySlotSchema),
  offer: offerSchema.omit({ madeBy: true, answerNote: true }).nullable(),
  /** Each step so far, as they were told it. */
  steps: z.array(z.object({ at: timestampSchema, words: z.string() })),
  canWithdraw: z.boolean(),
  /** Whether the organisation asks equality monitoring questions. */
  asksMonitoring: z.boolean(),
  /** The day what is held about them will be deleted, once this has ended. */
  deletedOn: daySchema.nullable(),
});

export type MyApplication = z.infer<typeof myApplicationSchema>;

export const answerOfferSchema = z.strictObject({
  answer: choice(['accept', 'decline'], peopleMessages.answer),
  note: paragraphs(1000),
});

export type AnswerOffer = z.infer<typeof answerOfferSchema>;

/** The version of the privacy notice a candidate was shown, as the server names it. */
const noticeVersionSchema = z.string().regex(/^[0-9]{1,4}\.[0-9]{1,4}$/);

/** The equality questions the organisation asks, as a form, with the privacy notice version to agree to. */
export const equalityQuestionsSchema = z.object({
  definition: formDefinitionSchema,
  privacyNoticeVersion: noticeVersionSchema,
  /** Whether they may still be answered. */
  open: z.boolean(),
});

export type EqualityQuestions = z.infer<typeof equalityQuestionsSchema>;

/** The candidate's own answers with the questions they answered, or null when they have not or have withdrawn. */
export const equalityAnswerSchema = z.object({
  response: z
    .object({
      definition: formDefinitionSchema,
      answers: projectedAnswersSchemas.applicant,
      privacyNoticeVersion: noticeVersionSchema,
      consentGivenAt: timestampSchema,
    })
    .nullable(),
});

export type EqualityAnswer = z.infer<typeof equalityAnswerSchema>;

export const equalityInputSchema = z.strictObject({
  /** The questions as they were shown, so an answer is never matched to another set. */
  questions: z.array(z.string().max(100)).min(1).max(20),
  answers: answersSchema,
  privacyNoticeVersion: noticeVersionSchema,
  consent: z.boolean().refine((given) => given, says(peopleMessages.consent)),
});

export type EqualityInput = z.infer<typeof equalityInputSchema>;

const own = {
  audience: 'portal',
  module: 'people',
  permission: 'people.applications.own',
  scope: 'own_person',
} as const;
const job = { params: z.strictObject({ vacancyId: idSchema }) } as const;
const application = { params: z.strictObject({ candidateId: idSchema }) } as const;
const file = { params: z.strictObject({ candidateId: idSchema, fileId: idSchema }) } as const;

export const getJobApplyState = defineRoute({
  ...own,
  ...job,
  method: 'GET',
  path: '/portal/recruitment/jobs/:vacancyId/application',
  summary: 'Read what an open job asks the caller for before they apply',
  responses: { 200: jobApplyStateSchema },
});

export const applyForJob = defineRoute({
  ...own,
  ...job,
  method: 'POST',
  path: '/portal/recruitment/jobs/:vacancyId/application',
  summary: 'Apply for an open job, with the answers already sent to its form',
  body: jobApplyInputSchema,
  responses: { 200: myApplicationSchema },
});

export const listMyApplications = defineRoute({
  ...own,
  method: 'GET',
  path: '/portal/recruitment/applications',
  summary: "List the caller's own job applications, newest first",
  responses: { 200: myApplicationsSchema },
});

export const getMyApplication = defineRoute({
  ...own,
  ...application,
  method: 'GET',
  path: '/portal/recruitment/applications/:candidateId',
  summary: "Read one of the caller's own job applications",
  responses: { 200: myApplicationSchema },
});

export const withdrawMyApplication = defineRoute({
  ...own,
  ...application,
  method: 'POST',
  path: '/portal/recruitment/applications/:candidateId/withdraw',
  summary: 'Withdraw a job application',
  responses: { 200: myApplicationSchema },
});

export const addMyDocument = defineRoute({
  ...own,
  method: 'POST',
  idempotent: true,
  path: '/portal/recruitment/applications/:candidateId/documents/:itemId/files',
  summary: 'Add a file the job asks for, scanned before it is stored',
  params: z.strictObject({ candidateId: idSchema, itemId: idSchema }),
  body: { raw: ['application/octet-stream'], maxBytes: MAX_FILE_BYTES },
  responses: { 201: documentSchema },
});

export const getMyDocument = defineRoute({
  ...own,
  ...file,
  method: 'GET',
  path: '/portal/recruitment/applications/:candidateId/files/:fileId',
  summary: 'Download a file the caller added to a job application',
  responses: { 200: { raw: fileTypes } },
});

export const removeMyDocument = defineRoute({
  ...own,
  ...file,
  method: 'DELETE',
  path: '/portal/recruitment/applications/:candidateId/files/:fileId',
  summary: 'Remove a file from a job application while it is being shortlisted',
  responses: { 204: null },
});

export const nameMyReferee = defineRoute({
  ...own,
  ...application,
  method: 'POST',
  path: '/portal/recruitment/applications/:candidateId/referees',
  summary: 'Name someone who can give the caller a reference, which emails nobody',
  body: nameRefereeSchema,
  responses: { 200: myApplicationSchema },
});

export const removeMyReferee = defineRoute({
  ...own,
  params: z.strictObject({ candidateId: idSchema, refereeId: idSchema }),
  method: 'DELETE',
  path: '/portal/recruitment/applications/:candidateId/referees/:refereeId',
  summary: 'Take out a referee nobody has asked yet',
  responses: { 200: myApplicationSchema },
});

export const chooseMyInterview = defineRoute({
  ...own,
  params: z.strictObject({ candidateId: idSchema, slotId: idSchema }),
  method: 'POST',
  path: '/portal/recruitment/applications/:candidateId/interviews/:slotId',
  summary: 'Choose an interview time, or change to another',
  responses: { 200: myApplicationSchema },
});

export const answerMyOffer = defineRoute({
  ...own,
  ...application,
  method: 'POST',
  path: '/portal/recruitment/applications/:candidateId/offer',
  summary: 'Accept or decline the offer of a job',
  body: answerOfferSchema,
  responses: { 200: myApplicationSchema },
});

export const getEqualityQuestions = defineRoute({
  ...own,
  ...application,
  method: 'GET',
  path: '/portal/recruitment/applications/:candidateId/equality-questions',
  summary: 'Read which equality monitoring questions the organisation asks',
  responses: { 200: equalityQuestionsSchema },
});

export const getMyEqualityAnswers = defineRoute({
  ...own,
  ...application,
  method: 'GET',
  path: '/portal/recruitment/applications/:candidateId/equality',
  summary: "Read the caller's own equality monitoring answers, if any",
  responses: { 200: equalityAnswerSchema },
});

export const saveMyEqualityAnswers = defineRoute({
  ...own,
  ...application,
  method: 'PUT',
  path: '/portal/recruitment/applications/:candidateId/equality',
  summary: 'Answer the equality monitoring questions, with consent',
  body: equalityInputSchema,
  responses: { 201: equalityAnswerSchema },
});

export const withdrawMyEqualityAnswers = defineRoute({
  ...own,
  ...application,
  method: 'DELETE',
  path: '/portal/recruitment/applications/:candidateId/equality',
  summary: "Withdraw consent and delete the caller's equality monitoring answers",
  responses: { 204: null },
});

export const portalPeopleRoutes = {
  getJobApplyState,
  applyForJob,
  listMyApplications,
  getMyApplication,
  withdrawMyApplication,
  addMyDocument,
  getMyDocument,
  removeMyDocument,
  nameMyReferee,
  removeMyReferee,
  chooseMyInterview,
  answerMyOffer,
  getEqualityQuestions,
  getMyEqualityAnswers,
  saveMyEqualityAnswers,
  withdrawMyEqualityAnswers,
} as const;
