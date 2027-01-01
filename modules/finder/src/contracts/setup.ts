// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How an organisation works with bids: its settings, the stages a bid moves
// through, the questions of its fit check, and its own lists. Everything here
// is the organisation's to name; Fairfold starts it with a usual set.

import { regionCodes } from '@pixel-scientists/atlas/contracts';
import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { finderMessages, says } from './messages.ts';
import {
  choice,
  currencySchema,
  line,
  minorSchema,
  optionalLine,
  paragraphs,
  timestampSchema,
  whole,
} from './schemas.ts';

/** Which bids somebody must sign off before they are sent. */
export const signOffRules = ['always', 'over', 'never'] as const;
export type SignOffRule = (typeof signOffRules)[number];

export const MAX_LOOKING_FOR = 30;
export const MAX_LOOKING_IN = 20;

const searchWord = optionalLine(60).refine(
  (value) => /[\p{L}\p{N}]/u.test(value),
  says(finderMessages.words),
);

export const settingsInputSchema = z
  .strictObject({
    signOff: choice(signOffRules, finderMessages.choice),
    signOffOverMinor: minorSchema.nullable(),
    closingDays: whole(1, 180, finderMessages.days),
    reportDays: whole(1, 180, finderMessages.days),
    lookingFor: z.array(searchWord).max(MAX_LOOKING_FOR),
    lookingIn: z.array(choice(regionCodes, finderMessages.choice)).max(MAX_LOOKING_IN),
    /**
     * How many days before a bid's deadline or a report's date its owner is
     * emailed, and emailed again; null for no email. Left out together,
     * they stay as they are.
     */
    remindDays: whole(1, 180, finderMessages.days).nullable().optional(),
    remindAgainDays: whole(1, 179, finderMessages.days).nullable().optional(),
  })
  .refine(({ signOff, signOffOverMinor }) => (signOff === 'over') === (signOffOverMinor !== null), {
    ...says(finderMessages.signOffOver),
    path: ['signOffOverMinor'],
  })
  .refine(
    ({ remindDays, remindAgainDays }) =>
      remindDays === undefined || remindAgainDays === undefined
        ? remindDays === remindAgainDays
        : remindAgainDays === null || (remindDays !== null && remindAgainDays < remindDays),
    { ...says(finderMessages.remindAgain), path: ['remindAgainDays'] },
  );
export type SettingsInput = z.infer<typeof settingsInputSchema>;

export const settingsSchema = z.strictObject({
  /** When they were last saved, or null where nobody has saved any. */
  updatedAt: timestampSchema.nullable(),
  signOff: z.enum(signOffRules),
  signOffOverMinor: minorSchema.nullable(),
  closingDays: z.int(),
  reportDays: z.int(),
  lookingFor: z.array(z.string()),
  lookingIn: z.array(z.enum(regionCodes)),
  remindDays: z.int().nullable(),
  remindAgainDays: z.int().nullable(),
  /** The workspace's own currency, which the amount above is in. */
  currency: currencySchema,
});
export type FinderSettings = z.infer<typeof settingsSchema>;

/** What Fairfold needs to know of a stage: being written, with the funder, or over in one of three ways. */
export const stageKinds = ['preparing', 'sent', 'won', 'lost', 'dropped'] as const;
export type StageKind = (typeof stageKinds)[number];

export const stageLabelSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  kind: z.enum(stageKinds),
});
export type StageLabel = z.infer<typeof stageLabelSchema>;

export const stageSchema = z.strictObject({
  ...stageLabelSchema.shape,
  archived: z.boolean(),
  /** How many bids are in it, which decides whether its kind can still change. */
  bids: z.int().min(0),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});
export type Stage = z.infer<typeof stageSchema>;
export const stageListSchema = z.strictObject({
  stages: z.array(stageSchema),
  /** When the newest change to any of them was, which a new order sends back (ADR 0089). */
  updatedAt: timestampSchema.nullable(),
});

export const stageInputSchema = z.strictObject({
  name: line(60, finderMessages.name),
  kind: choice(stageKinds, finderMessages.choice),
});
export type StageInput = z.infer<typeof stageInputSchema>;
export const stageUpdateSchema = z.strictObject({
  ...stageInputSchema.shape,
  archived: z.boolean(),
});
export type StageUpdate = z.infer<typeof stageUpdateSchema>;

/** Every id of a list, in the order it should be in. */
export const orderSchema = z.strictObject({ ids: z.array(idSchema).max(200) });
export type Order = z.infer<typeof orderSchema>;

/** The organisation's own lists. */
export const choiceLists = ['answer_topic', 'result_reason', 'budget_heading'] as const;
export type ChoiceList = (typeof choiceLists)[number];

export const choiceSchema = z.strictObject({
  id: idSchema,
  list: z.enum(choiceLists),
  name: z.string(),
  archived: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});
export type Choice = z.infer<typeof choiceSchema>;
export const choiceListSchema = z.strictObject({ choices: z.array(choiceSchema) });
export const choiceInputSchema = z.strictObject({
  list: choice(choiceLists, finderMessages.choice),
  name: line(80, finderMessages.name),
});
export type ChoiceInput = z.infer<typeof choiceInputSchema>;
export const choiceUpdateSchema = z.strictObject({
  name: line(80, finderMessages.name),
  archived: z.boolean(),
});
export type ChoiceUpdate = z.infer<typeof choiceUpdateSchema>;

/** How much a fit question counts. */
export const weights = [1, 2, 3] as const;
export const MAX_FIT_QUESTIONS = 40;

export const fitQuestionInputSchema = z.strictObject({
  question: line(200, finderMessages.question),
  guidance: paragraphs(500),
  weight: whole(1, 3, finderMessages.weight),
  /** A no to this one means the fund is not for them. */
  must: z.boolean(),
});
export type FitQuestionInput = z.infer<typeof fitQuestionInputSchema>;
export const fitQuestionUpdateSchema = z.strictObject({
  ...fitQuestionInputSchema.shape,
  archived: z.boolean(),
});
export type FitQuestionUpdate = z.infer<typeof fitQuestionUpdateSchema>;
export const fitQuestionSchema = z.strictObject({
  id: idSchema,
  question: z.string(),
  guidance: z.string().nullable(),
  weight: z.int().min(1).max(3),
  must: z.boolean(),
  archived: z.boolean(),
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
});
export type FitQuestion = z.infer<typeof fitQuestionSchema>;
export const fitQuestionListSchema = z.strictObject({
  questions: z.array(fitQuestionSchema),
  /** When the newest change to any of them was, which a new order sends back (ADR 0089). */
  updatedAt: timestampSchema.nullable(),
});
