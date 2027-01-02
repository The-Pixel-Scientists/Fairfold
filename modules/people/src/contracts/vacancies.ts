// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A vacancy: the job and its advert, how candidates are chosen for it, and
// what they are asked at interview. The three are saved apart, because they
// are different people's work and close at different times: how someone is
// chosen is fixed once the job is advertised, and the interview questions
// may still change until the interviews.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { peopleMessages, says } from './messages.ts';
import {
  amountMinorSchema,
  choice,
  countSchema,
  cursorSchema,
  line,
  namedSchema,
  optionalLine,
  pageOf,
  paragraphs,
  timestampSchema,
} from './schemas.ts';
import { MAX_NAMED_REFEREES } from './references.ts';
import { scorersSchema, stageKinds } from './settings.ts';

export const vacancyStatuses = [
  'draft',
  'asked',
  'approved',
  'open',
  'closed',
  'cancelled',
] as const;

export type VacancyStatus = (typeof vacancyStatuses)[number];

export const salaryPeriods = ['year', 'month', 'day', 'hour'] as const;

export type SalaryPeriod = (typeof salaryPeriods)[number];

export const MAX_DESCRIPTION = 8000;
export const MAX_CRITERIA = 30;
export const MAX_PANEL = 30;
export const MAX_QUESTIONS = 40;
export const MAX_DOCUMENTS = 10;

export const vacancyInputSchema = z
  .strictObject({
    title: line(120, peopleMessages.title),
    reference: optionalLine(40),
    summary: optionalLine(300),
    description: paragraphs(MAX_DESCRIPTION),
    place: optionalLine(200),
    /** In the organisation's words, such as "Full time" or "21 hours over three days". */
    hours: optionalLine(200),
    contractId: idSchema.nullable(),
    salaryFromMinor: amountMinorSchema.nullable(),
    salaryToMinor: amountMinorSchema.nullable(),
    salaryPer: choice(salaryPeriods, peopleMessages.salaryPer),
    salaryNote: optionalLine(200),
    posts: z
      .int(says(peopleMessages.posts))
      .min(1, says(peopleMessages.posts))
      .max(500, says(peopleMessages.posts)),
    /** Why the post is needed, for whoever approves it. Never published. */
    businessCase: paragraphs(2000),
    closesAt: z.iso.datetime(says(peopleMessages.closesAt)).nullable(),
    /** The form candidates answer, or null to send a message instead. */
    formId: idSchema.nullable(),
    leadId: idSchema.nullable(),
    documents: z
      .array(z.strictObject({ itemId: idSchema, required: z.boolean() }))
      .max(MAX_DOCUMENTS),
  })
  .refine(
    ({ salaryFromMinor: from, salaryToMinor: to }) => from === null || to === null || to >= from,
    { ...says(peopleMessages.salaryRange), path: ['salaryToMinor'] },
  );

export type VacancyInput = z.infer<typeof vacancyInputSchema>;

/** Null for one being added; an id the vacancy already has keeps its scores. */
const ownId = idSchema.nullable();

export const criterionInputSchema = z
  .strictObject({
    id: ownId,
    name: line(200, peopleMessages.criterionName),
    /** What good looks like, for the panel. Never published. */
    guidance: paragraphs(1000),
    essential: z.boolean(),
    atSift: z.boolean(),
    atInterview: z.boolean(),
    weight: z
      .int(says(peopleMessages.weight))
      .min(1, says(peopleMessages.weight))
      .max(5, says(peopleMessages.weight)),
  })
  .refine(({ atSift, atInterview }) => atSift || atInterview, {
    ...says(peopleMessages.criterionUsed),
    path: ['atSift'],
  });

export type CriterionInput = z.infer<typeof criterionInputSchema>;

export const panelInputSchema = z
  .strictObject({ membershipId: idSchema, sifts: z.boolean(), interviews: z.boolean() })
  .refine(({ sifts, interviews }) => sifts || interviews, {
    ...says(peopleMessages.panelUsed),
    path: ['sifts'],
  });

export type PanelInput = z.infer<typeof panelInputSchema>;

/** How candidates are chosen: who scores them, on what, and what the panel is not shown. */
export const selectionInputSchema = z.strictObject({
  blind: z.boolean(),
  scorersNeeded: scorersSchema,
  /** How many referees a candidate is asked to name. */
  refereesWanted: z
    .int(says(peopleMessages.refereesWanted))
    .min(0, says(peopleMessages.refereesWanted))
    .max(MAX_NAMED_REFEREES, says(peopleMessages.refereesWanted)),
  /** The ids of the form's questions the panel is not shown while it shortlists. */
  hiddenFields: z.array(z.string().max(100)).max(200),
  criteria: z.array(criterionInputSchema).max(MAX_CRITERIA),
  panel: z
    .array(panelInputSchema)
    .max(MAX_PANEL)
    .refine(
      (panel) => new Set(panel.map(({ membershipId }) => membershipId)).size === panel.length,
      says(peopleMessages.panelOnce),
    ),
});

export type SelectionInput = z.infer<typeof selectionInputSchema>;

export const questionInputSchema = z.strictObject({
  id: ownId,
  words: line(500, peopleMessages.questionWords),
  listenFor: paragraphs(1000),
  criterionId: idSchema.nullable(),
});

export const questionsInputSchema = z.strictObject({
  questions: z.array(questionInputSchema).max(MAX_QUESTIONS),
});

export type QuestionsInput = z.infer<typeof questionsInputSchema>;

export const vacancyStatusInputSchema = z.strictObject({
  status: choice(['open', 'closed', 'cancelled'], peopleMessages.status),
  /** Set once the member has read that some candidates have no outcome, to cancel the vacancy anyway. */
  goAhead: z.boolean(),
});

export type VacancyStatusInput = z.infer<typeof vacancyStatusInputSchema>;

export const decideVacancySchema = z.strictObject({
  outcome: choice(['approve', 'reject'], peopleMessages.outcome),
});

export type DecideVacancy = z.infer<typeof decideVacancySchema>;

export const finishSiftSchema = z.strictObject({ goAhead: z.boolean() });

export type FinishSift = z.infer<typeof finishSiftSchema>;

const vacancyShape = {
  id: idSchema,
  title: z.string(),
  reference: z.string(),
  status: z.enum(vacancyStatuses),
  posts: z.int(),
  closesAt: timestampSchema.nullable(),
  openedAt: timestampSchema.nullable(),
  closedAt: timestampSchema.nullable(),
  siftFinishedAt: timestampSchema.nullable(),
  lead: namedSchema.nullable(),
  /** Everyone who has applied, and where those still in it stand. */
  applied: countSchema,
  toSift: countSchema,
  atInterview: countSchema,
  atOffer: countSchema,
  hired: countSchema,
  updatedAt: timestampSchema,
};

export const vacancySummarySchema = z.object(vacancyShape);

export type VacancySummary = z.infer<typeof vacancySummarySchema>;

export const vacancyQuerySchema = z.strictObject({
  status: z.enum(['live', ...vacancyStatuses]).optional(),
  /** Words in the title or the reference. A job title is not personal, so it may be in a URL. */
  words: z.string().trim().max(100).optional(),
  cursor: cursorSchema.optional(),
});

export type VacancyQuery = z.infer<typeof vacancyQuerySchema>;

export const vacancyPageSchema = z.object({
  counts: z.object({
    live: countSchema,
    draft: countSchema,
    asked: countSchema,
    approved: countSchema,
    open: countSchema,
    closed: countSchema,
    cancelled: countSchema,
  }),
  ...pageOf(vacancySummarySchema).shape,
});

export type VacancyPage = z.infer<typeof vacancyPageSchema>;

export const criterionSchema = z.object({
  id: idSchema,
  name: z.string(),
  guidance: z.string(),
  essential: z.boolean(),
  atSift: z.boolean(),
  atInterview: z.boolean(),
  weight: z.int(),
  /** Whether anyone has scored on it, so it can no longer be taken out. */
  scored: z.boolean(),
});

export type Criterion = z.infer<typeof criterionSchema>;

export const questionSchema = z.object({
  id: idSchema,
  words: z.string(),
  listenFor: z.string(),
  criterionId: idSchema.nullable(),
});

export type InterviewQuestion = z.infer<typeof questionSchema>;

export const panelMemberSchema = z.object({
  id: idSchema,
  membershipId: idSchema,
  name: z.string().nullable(),
  sifts: z.boolean(),
  interviews: z.boolean(),
  /** Candidates they have sent scores for at each step, and still have to score. */
  siftSent: countSchema,
  siftToDo: countSchema,
  interviewSent: countSchema,
  interviewToDo: countSchema,
});

export type PanelMember = z.infer<typeof panelMemberSchema>;

/** A question on the vacancy's form, and whether the panel is shown its answer while it shortlists. */
export const formQuestionSchema = z.object({
  id: z.string(),
  label: z.string(),
  hidden: z.boolean(),
  /** A question that says who someone is, which a blind panel is never shown. */
  identifies: z.boolean(),
});

export type FormQuestion = z.infer<typeof formQuestionSchema>;

export const vacancySchema = z.object({
  ...vacancyShape,
  summary: z.string(),
  description: z.string(),
  place: z.string(),
  hours: z.string(),
  contract: namedSchema.nullable(),
  salaryFromMinor: amountMinorSchema.nullable(),
  salaryToMinor: amountMinorSchema.nullable(),
  currency: z.string(),
  salaryPer: z.enum(salaryPeriods),
  salaryNote: z.string(),
  businessCase: z.string(),
  form: namedSchema.nullable(),
  documents: z.array(z.object({ itemId: idSchema, name: z.string(), required: z.boolean() })),
  blind: z.boolean(),
  scorersNeeded: z.int(),
  refereesWanted: z.int(),
  scoreWords: z.array(z.string()),
  hiddenFields: z.array(z.string()),
  formQuestions: z.array(formQuestionSchema),
  criteria: z.array(criterionSchema),
  panel: z.array(panelMemberSchema),
  questions: z.array(questionSchema),
  /** When the questions last changed. The rest of the vacancy has a time of its own. */
  questionsUpdatedAt: timestampSchema,
  /** How many candidates are at each stage, in the settings' order. */
  stages: z.array(
    z.object({ id: idSchema, name: z.string(), kind: z.enum(stageKinds), candidates: countSchema }),
  ),
  /** The approval that was last asked for, if one was. */
  approval: z
    .object({
      askedBy: z.string().nullable(),
      askedAt: timestampSchema,
      standing: z.enum(['pending', 'approved', 'rejected', 'withdrawn']),
      needed: z.int(),
      given: z.int(),
      /** Whether the caller asked for it, so someone else must decide. */
      mine: z.boolean(),
      /** Whether the caller has already decided. */
      decided: z.boolean(),
    })
    .nullable(),
  /** Whether the organisation wants a vacancy approved before it is advertised. */
  needsApproval: z.boolean(),
  /** Whether who candidates are is hidden from the caller now, because they are shortlisting. */
  hiddenFromMe: z.boolean(),
  /** Whether the caller has applied, so is not shown the questions or what the panel looks for. */
  appliedMyself: z.boolean(),
  /** Whether nobody has applied, so it may be removed. */
  removable: z.boolean(),
  createdAt: timestampSchema,
});

export type Vacancy = z.infer<typeof vacancySchema>;

/** What a vacancy can choose from. */
export const vacancyChoicesSchema = z.object({
  forms: z.array(namedSchema),
  /** Members who may run a vacancy, and those who may sit on a panel. */
  leads: z.array(namedSchema),
  scorers: z.array(namedSchema),
  contracts: z.array(namedSchema),
  documents: z.array(namedSchema),
  currency: z.string(),
});

export type VacancyChoices = z.infer<typeof vacancyChoicesSchema>;
