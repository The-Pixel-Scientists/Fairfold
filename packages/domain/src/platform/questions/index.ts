// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The question bank (issue 196): questions a funder saves once and adds to
// any application, progress report or survey form, so the answers can be
// compared across programmes. A form gets a copy that names the banked
// question (`bankQuestion` in the form definition); the copy is the form's
// own, so a change to the bank never changes a published form.
//
// What a banked question asks, and how it can be answered, never changes
// once saved: its type and its options stay, so every answer to it can be
// counted together. Its wording, hint and topic can be improved, which makes
// a new version. A question no longer wanted is retired: it leaves the list
// to add from, and every form that asks it keeps asking it.
//
// `platform.questions.manage` opens the bank. The figures compared across
// forms are totals only, and only from tools the member may read answers in.

import '../../jitless/index.ts';

import { z } from 'zod';

import { defineRoute } from '../../api/route.ts';
import { fieldSchema, formDefinitionSchema, type Question } from '../../forms/index.ts';
import { idSchema } from '../../id.ts';

/** The most questions one funder's bank holds. */
export const MAX_BANK_QUESTIONS = 2000;

/** Groups the bank, such as "About your organisation" or "Outcomes". */
export const questionTopicSchema = z.string().trim().min(1).max(80);

export const bankMessages = {
  notAQuestion: 'Choose a question. Text for applicants to read cannot be saved to the bank.',
  notValid: 'Finish the question before you save it to the bank: it has problems to fix.',
  full: `The question bank is full. Retire questions you no longer use first.`,
  retired: 'This question is retired. Restore it before you change it.',
  noChange: 'Nothing has changed.',
} as const;

/**
 * The question as the bank keeps it: no conditions and no total held to another
 * answer, which name other questions, and no link to itself.
 */
export function asBanked(question: Question): Question {
  const copy: Question = { ...question, conditions: [] };
  delete copy.bankQuestion;
  if (copy.type === 'table') {
    copy.columns = copy.columns.map((column) => {
      const kept = { ...column };
      if ('mustEqual' in kept) delete kept.mustEqual;
      return kept;
    });
  }
  return copy;
}

/** True when the question passes every rule a form holds it to, on its own. */
export function questionProblems(question: Question): readonly string[] {
  const parsed = formDefinitionSchema.safeParse({
    sections: [{ id: 's_bank', title: 'Bank', fields: [asBanked(question)] }],
  });
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}

const questionSchema = fieldSchema.refine((field) => field.type !== 'content', {
  error: bankMessages.notAQuestion,
}) as unknown as z.ZodType<Question>;

/** How many forms ask a banked question, by kind. */
export const questionUseCountsSchema = z.strictObject({
  applicationForms: z.int().min(0),
  reportForms: z.int().min(0),
  surveys: z.int().min(0),
});

export const bankQuestionSchema = z.strictObject({
  id: idSchema,
  question: questionSchema,
  topic: z.string().nullable(),
  version: z.int().min(1),
  retired: z.boolean(),
  updatedAt: z.iso.datetime(),
  uses: questionUseCountsSchema,
});

export type BankQuestion = z.infer<typeof bankQuestionSchema>;

export const questionBankSchema = z.strictObject({
  questions: z.array(bankQuestionSchema),
  topics: z.array(z.string()),
  figures: z.strictObject({
    saved: z.int().min(0),
    inUse: z.int().min(0),
    retired: z.int().min(0),
    forms: z.int().min(0),
  }),
});

export type QuestionBank = z.infer<typeof questionBankSchema>;

export const questionUseKinds = ['application', 'report', 'survey'] as const;
export type QuestionUseKind = (typeof questionUseKinds)[number];

/**
 * The answers one form has had to the question, as totals. `options` counts
 * each answer of a choice or yes or no question; `total` sums a number or
 * an amount. Neither is given for a question whose answers are seen only in
 * totals, or are special category: those count only as answered.
 */
export const questionUseSchema = z.strictObject({
  kind: z.enum(questionUseKinds),
  /** The round's id for an application or report form; the form's id for a survey. */
  id: idSchema,
  title: z.string(),
  /** The programme a round belongs to; null for a survey. */
  programme: z.string().nullable(),
  /** False when the member may not read this tool's answers: then no figures. */
  figures: z.boolean(),
  answered: z.int().min(0),
  options: z
    .array(z.strictObject({ value: z.string(), label: z.string(), count: z.int().min(0) }))
    .nullable(),
  total: z.number().nullable(),
});

export type QuestionUse = z.infer<typeof questionUseSchema>;

export const bankQuestionDetailSchema = z.strictObject({
  question: bankQuestionSchema,
  usedIn: z.array(questionUseSchema),
});

export type BankQuestionDetail = z.infer<typeof bankQuestionDetailSchema>;

export const saveBankQuestionSchema = z.strictObject({
  question: questionSchema,
  topic: questionTopicSchema.nullable(),
});

export type SaveBankQuestion = z.infer<typeof saveBankQuestionSchema>;

/** What may change once saved: the wording, the hint and the topic. */
export const changeBankQuestionSchema = z.strictObject({
  label: z.string().trim().min(1).max(500),
  hint: z.string().trim().min(1).max(1000).nullable(),
  topic: questionTopicSchema.nullable(),
  /** The version the member changed, for a caller that does not say when it read the question (ADR 0089). */
  version: z.int().min(1).optional(),
});

export type ChangeBankQuestion = z.infer<typeof changeBankQuestionSchema>;

const manage = {
  audience: 'console',
  module: 'platform',
  permission: 'platform.questions.manage',
  scope: 'tenant',
} as const;

const params = z.strictObject({ questionId: idSchema });

export const listBankQuestions = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/question-bank',
  summary: "List the funder's question bank, with how many forms ask each question",
  responses: { 200: questionBankSchema },
});

export const getBankQuestion = defineRoute({
  ...manage,
  method: 'GET',
  path: '/console/question-bank/:questionId',
  summary: 'Read a banked question, the forms that ask it and the totals of their answers',
  params,
  responses: { 200: bankQuestionDetailSchema },
});

export const saveBankQuestion = defineRoute({
  ...manage,
  method: 'POST',
  idempotent: true,
  path: '/console/question-bank',
  summary: 'Save a question to the bank',
  body: saveBankQuestionSchema,
  responses: { 201: bankQuestionSchema },
});

export const changeBankQuestion = defineRoute({
  ...manage,
  method: 'PUT',
  refusesStale: true,
  path: '/console/question-bank/:questionId',
  summary: "Change a banked question's wording, hint or topic",
  params,
  body: changeBankQuestionSchema,
  responses: { 200: bankQuestionSchema },
});

export const retireBankQuestion = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/question-bank/:questionId/retire',
  summary: 'Retire a banked question: forms that ask it keep it',
  params,
  responses: { 200: bankQuestionSchema },
});

export const restoreBankQuestion = defineRoute({
  ...manage,
  method: 'POST',
  path: '/console/question-bank/:questionId/restore',
  summary: 'Bring a retired question back into the bank',
  params,
  responses: { 200: bankQuestionSchema },
});

export const questionBankRoutes = {
  listBankQuestions,
  getBankQuestion,
  saveBankQuestion,
  changeBankQuestion,
  retireBankQuestion,
  restoreBankQuestion,
};
