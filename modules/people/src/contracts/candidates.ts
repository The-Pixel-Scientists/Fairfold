// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Candidates as staff see them. `name` and `person` are null, and `hidden`
// is true, while the reader is shortlisting that job blind; they are also
// null once the record is cleared. Answers come with the form's definition,
// already cut to the questions the reader may see.

import { idSchema } from '@pixel-scientists/domain';
import { projectedAnswersSchemas } from '@pixel-scientists/domain/api';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { formDefinitionSchema } from '@pixel-scientists/domain/forms';
import { z } from 'zod';

import { peopleMessages, says } from './messages.ts';
import {
  amountMinorSchema,
  choice,
  countSchema,
  cursorSchema,
  daySchema,
  namedSchema,
  optionalLine,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { stageKinds } from './settings.ts';
import { salaryPeriods } from './vacancies.ts';

export const MAX_NOTE = 2000;
export const MAX_MESSAGE = 4000;
export const MAX_TERMS = 4000;
export const MAX_BULK = 100;

export const steps = ['sift', 'interview'] as const;

export type Step = (typeof steps)[number];

export const stepQuerySchema = z.strictObject({ step: z.enum(steps) });

export const offerStatuses = ['made', 'accepted', 'declined', 'withdrawn'] as const;

export type OfferStatus = (typeof offerStatuses)[number];

export const personSchema = z.object({
  personId: idSchema,
  name: z.string().nullable(),
  /** False for someone erased or merged away, whose page no longer opens. */
  current: z.boolean(),
});

export type Person = z.infer<typeof personSchema>;

export const stageLabelSchema = z.object({
  id: idSchema,
  name: z.string(),
  kind: z.enum(stageKinds),
});

export type StageLabel = z.infer<typeof stageLabelSchema>;

const candidateShape = {
  id: idSchema,
  vacancy: namedSchema,
  /** What the panel knows them by: 1, 2, 3 in the order they applied. */
  number: z.int(),
  name: z.string().nullable(),
  hidden: z.boolean(),
  stage: stageLabelSchema,
  stageSince: timestampSchema,
  appliedAt: timestampSchema,
  endedAt: timestampSchema.nullable(),
  /** Set once what was held about them has been deleted. */
  clearedAt: timestampSchema.nullable(),
  /** People who have sent scores at the step they are at, and how many are asked for. */
  scored: countSchema,
  scoresNeeded: countSchema,
  /** Their average so far across the panel, out of the scale's top score. Null while hidden or unscored. */
  average: z.number().nullable(),
  /** Files the job needs that they have not sent. */
  documentsMissing: countSchema,
};

export const candidateSummarySchema = z.object(candidateShape);

export type CandidateSummary = z.infer<typeof candidateSummarySchema>;

/** The words of a name are personal, so the search goes in the body and never in a URL. */
export const candidateQuerySchema = z.strictObject({
  words: z.string().trim().max(100).optional(),
  vacancy: idSchema.optional(),
  stage: idSchema.optional(),
  /** `open` for those still in it; a kind for one part of it; `reference` for those with one to read. */
  standing: z.enum(['open', ...stageKinds, 'reference']).optional(),
  cursor: cursorSchema.optional(),
});

export type CandidateQuery = z.infer<typeof candidateQuerySchema>;

export const candidatePageSchema = pageOf(candidateSummarySchema);

export type CandidatePage = z.infer<typeof candidatePageSchema>;

/** What someone sent with their form, cut to what the reader may see. */
export const answersShownSchema = z.object({
  definition: formDefinitionSchema,
  answers: projectedAnswersSchemas.staff,
  /** How many of the form's questions the reader is not shown. */
  hidden: countSchema,
});

export type AnswersShown = z.infer<typeof answersShownSchema>;

export const documentSchema = z.strictObject({
  ...fileViewSchema.shape,
  item: z.strictObject({ id: idSchema, name: z.string() }),
});

export type CandidateDocument = z.infer<typeof documentSchema>;

export const scoreLineSchema = z.object({
  criterionId: idSchema,
  score: z.int().nullable(),
  note: z.string(),
});

export const sheetSchema = z.object({
  id: idSchema,
  step: z.enum(steps),
  scorer: z.string().nullable(),
  sentAt: timestampSchema,
  scores: z.array(scoreLineSchema),
  /** Weighted, out of the scale's top score. */
  average: z.number().nullable(),
  comment: z.string(),
});

export type Sheet = z.infer<typeof sheetSchema>;

export const offerSchema = z.object({
  id: idSchema,
  status: z.enum(offerStatuses),
  salaryMinor: amountMinorSchema.nullable(),
  currency: z.string(),
  salaryPer: z.enum(salaryPeriods),
  startsOn: daySchema.nullable(),
  replyBy: daySchema.nullable(),
  terms: z.string(),
  madeAt: timestampSchema,
  madeBy: z.string().nullable(),
  answeredAt: timestampSchema.nullable(),
  answerNote: z.string(),
});

export type Offer = z.infer<typeof offerSchema>;

export const offerCheckSchema = z.object({
  itemId: idSchema,
  name: z.string(),
  level: z.string(),
  seenOn: daySchema.nullable(),
  seenBy: z.string().nullable(),
  updatedAt: timestampSchema,
});

export type OfferCheck = z.infer<typeof offerCheckSchema>;

export const candidateSlotSchema = z.object({
  id: idSchema,
  stage: z.string(),
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  place: z.string(),
  outcome: z.enum(['came', 'missed']).nullable(),
});

export const candidateSchema = z.object({
  ...candidateShape,
  person: personSchema.nullable(),
  /** Whether they had applied for this job before this, which is said even while names are hidden. */
  appliedBefore: z.boolean(),
  /** Their other applications for this job, first to last. Empty while names are hidden. */
  otherApplications: z.array(z.object({ id: idSchema, number: z.int() })),
  source: z.enum(['portal', 'staff']),
  heard: namedSchema.nullable(),
  message: z.string(),
  answers: answersShownSchema.nullable(),
  documents: z.array(documentSchema),
  documentsWanted: z.array(
    z.object({ id: idSchema, name: z.string(), required: z.boolean(), sent: z.boolean() }),
  ),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  /** Staff's own note. Empty while hidden, because it may say who they are. */
  note: z.string(),
  criteria: z.array(
    z.object({
      id: idSchema,
      name: z.string(),
      essential: z.boolean(),
      weight: z.int(),
      atSift: z.boolean(),
      atInterview: z.boolean(),
    }),
  ),
  scoreWords: z.array(z.string()),
  /** Scores sent, less those the reader may not see until they send their own. */
  sheets: z.array(sheetSchema),
  /** How many of the scores sent are held back from the reader for that reason. */
  sheetsHeldBack: countSchema,
  slots: z.array(candidateSlotSchema),
  offers: z.array(offerSchema),
  checks: z.array(offerCheckSchema),
  moves: z.array(
    z.object({
      id: idSchema,
      at: timestampSchema,
      /** The member who made it, or null for the candidate themselves. */
      by: z.string().nullable(),
      from: z.string().nullable(),
      to: z.string(),
      reason: z.string().nullable(),
      note: z.string(),
    }),
  ),
  /** The day the settings have this record deleted, once their application has ended. */
  clearsOn: daySchema.nullable(),
});

export type Candidate = z.infer<typeof candidateSchema>;

export const candidateInputSchema = z.strictObject({
  vacancyId: idSchema,
  personId: idSchema,
  heardId: idSchema.nullable(),
  message: paragraphs(MAX_MESSAGE),
});

export type CandidateInput = z.infer<typeof candidateInputSchema>;

export const candidateChangeSchema = z.strictObject({
  heardId: idSchema.nullable(),
  note: paragraphs(MAX_NOTE),
});

export type CandidateChange = z.infer<typeof candidateChangeSchema>;

export const moveCandidatesSchema = z.strictObject({
  candidateIds: z
    .array(idSchema)
    .min(1, says(peopleMessages.candidates))
    .max(MAX_BULK, says(peopleMessages.candidates))
    .refine((ids) => new Set(ids).size === ids.length, says(peopleMessages.candidates)),
  stageId: idSchema,
  /** Needed for a stage that means they were not taken further. */
  reasonId: idSchema.nullable(),
  note: paragraphs(MAX_NOTE),
  /** Whether to email them that there is news, where the settings allow it. */
  tell: z.boolean(),
  /** Set once the member has read that some have too few scores. */
  goAhead: z.boolean(),
});

export type MoveCandidates = z.infer<typeof moveCandidatesSchema>;

export const movedSchema = z.object({ moved: countSchema });

export const offerInputSchema = z.strictObject({
  salaryMinor: amountMinorSchema.nullable(),
  salaryPer: choice(salaryPeriods, peopleMessages.salaryPer),
  startsOn: z.iso.date(says(peopleMessages.startsOn)).nullable(),
  replyBy: z.iso.date(says(peopleMessages.replyBy)).nullable(),
  terms: paragraphs(MAX_TERMS),
  /** Why them, kept in the record of the choice and never shown to the candidate. */
  why: paragraphs(MAX_NOTE).refine((words) => words !== '', says(peopleMessages.message)),
  tell: z.boolean(),
});

export type OfferInput = z.infer<typeof offerInputSchema>;

export const offerStatusInputSchema = z.strictObject({
  status: choice(['accepted', 'declined', 'withdrawn'], peopleMessages.offerStatus),
  note: paragraphs(1000),
});

export type OfferStatusInput = z.infer<typeof offerStatusInputSchema>;

export const offerCheckInputSchema = z.strictObject({
  /** Null to record that it has not been seen after all. */
  seenOn: z.iso.date(says(peopleMessages.seenOn)).nullable(),
  level: optionalLine(60),
});

export type OfferCheckInput = z.infer<typeof offerCheckInputSchema>;

/**
 * One person's applications, for their shared record. Where the reader is
 * shortlisting blind for one of them, `heldBack` says only that there may be
 * more than is shown, whether or not there is: anything else would name them.
 */
export const personRecruitmentSchema = z.object({
  candidates: z.array(candidateSummarySchema),
  heldBack: z.boolean(),
});

export type PersonRecruitment = z.infer<typeof personRecruitmentSchema>;

export const personQuerySchema = z.strictObject({ person: idSchema });
