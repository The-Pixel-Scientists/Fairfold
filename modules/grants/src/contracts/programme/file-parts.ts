// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The parts of a set-up file (./file.ts) that point at other things: a
// round's flow, its reminders and reviewers, and the labels, fields and saved
// views the programme uses. In a file each thing goes by its name or its
// key, never the id it has in one organisation, so it means the same wherever
// the file is opened. A colleague is the one exception: only their
// membership's id is there, with no name. It finds them again in the
// organisation the file came from and nobody anywhere else.

import { idSchema } from '@pixel-scientists/domain';
import {
  catalogueParams,
  currencySchema,
  customFieldKeySchema,
  customFieldsSchema,
  customValueSchema,
  customValuesSchema,
} from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import {
  flowConditionSchema,
  flowPathSchema,
  MAX_ACTIONS,
  MAX_ARRIVAL_RULES,
  MAX_PATHS,
} from '../flow/flow.ts';
import { reminderSettingInputSchema } from '../reminders/inputs.ts';
import { labelInputSchema } from '../triage/schemas.ts';
import { viewFilterSchema, viewInputSchema } from '../views/schemas.ts';
import { voteInputSchema } from '../votes/routes.ts';
import { programmeCaseInputSchema } from './case.ts';
import { programmeMessages } from './messages.ts';
import { line } from './text.ts';

/**
 * The most of each a file holds. An organisation has no limit of its own on
 * any of them, so a download keeps to these (server/programme/file-read.ts).
 */
export const MAX_FILE_LABELS = 1000;
export const MAX_FILE_VIEWS = 1000;
export const MAX_FILE_REVIEWERS = 1000;
export const MAX_FILE_VOTES = 10;

/** A stage, by its name in the round. */
const stageName = line(60, programmeMessages.stageName);
const { name: labelName } = labelInputSchema.shape;
const conditions = flowPathSchema.shape.when;

const at = z.int().min(0).max(4000);

export const flowFileSchema = z
  .strictObject({
    open: z.boolean(),
    arrival: z
      .array(z.strictObject({ when: z.array(flowConditionSchema).min(1).max(10), to: stageName }))
      .max(MAX_ARRIVAL_RULES),
    paths: z
      .array(
        z.strictObject({
          /** Null for a path from every other stage. */
          from: stageName.nullable(),
          to: stageName,
          label: flowPathSchema.shape.label,
          when: conditions,
          signOff: flowPathSchema.shape.signOff,
          signOffWhen: conditions,
        }),
      )
      .max(MAX_PATHS),
    actions: z
      .array(
        z.discriminatedUnion('do', [
          z.strictObject({ stage: stageName, do: z.literal('owner'), colleague: idSchema }),
          z.strictObject({
            stage: stageName,
            do: z.literal('team'),
            team: z.string().trim().min(1).max(200),
          }),
          z.strictObject({ stage: stageName, do: z.literal('label'), label: labelName }),
          z.strictObject({
            stage: stageName,
            do: z.literal('field'),
            key: customFieldKeySchema,
            value: customValueSchema,
          }),
        ]),
      )
      .max(MAX_ACTIONS),
    /** Where each stage sits on the drawing. */
    layout: z.array(z.strictObject({ stage: stageName, x: at, y: at })).max(100),
  })
  // What a saved flow must hold too (../flow/flow.ts), so a file changed by hand cannot get round it.
  .refine(
    ({ paths }) =>
      new Set(paths.map(({ from, to }) => JSON.stringify([from, to]))).size === paths.length &&
      paths.every(
        ({ from, to, signOff, signOffWhen }) =>
          from !== to && (signOff !== 'when' || signOffWhen.length > 0),
      ),
    { error: programmeMessages.filePaths, params: catalogueParams, path: ['paths'] },
  );

export type FlowFile = z.infer<typeof flowFileSchema>;

/** Every stage a flow in a file names. */
export const stagesNamedIn = (flow: FlowFile): string[] => [
  ...flow.arrival.map(({ to }) => to),
  ...flow.paths.flatMap(({ from, to }) => (from === null ? [to] : [from, to])),
  ...flow.actions.map(({ stage }) => stage),
  ...flow.layout.map(({ stage }) => stage),
];

/** A round's reminders with their words. A template's id belongs to one programme, so none is here. */
export const remindersFileSchema = reminderSettingInputSchema.refine(
  (setting) =>
    [setting.draft, setting.review, setting.opening, setting.report, setting.escalation].every(
      (part) => part === undefined || part.templateId === null,
    ),
  { error: programmeMessages.fileReminderWords, params: catalogueParams },
);

export type RemindersFile = z.infer<typeof remindersFileSchema>;

export const colleaguesFileSchema = z.array(idSchema).max(MAX_FILE_REVIEWERS);

/**
 * A round's community votes as they were set up: the words, the way of voting,
 * the dates and who may join. The ballot, the voters and the count are about
 * people who applied and voted, so none of them is here.
 */
export const votesFileSchema = z.array(voteInputSchema).max(MAX_FILE_VOTES);

export type VotesFile = z.infer<typeof votesFileSchema>;

/**
 * The programme's business case, only where whoever downloads the file asks
 * for it. The board decision behind it was about one programme, so it stays.
 */
export const caseFileSchema = programmeCaseInputSchema.omit({ boardDecisionId: true });

export type CaseFile = z.infer<typeof caseFileSchema>;

export const labelsFileSchema = z.array(labelInputSchema).max(MAX_FILE_LABELS);

export type LabelsFile = z.infer<typeof labelsFileSchema>;

export const fieldsFileSchema = customFieldsSchema.shape.fields;

/**
 * What the programme holds in the funder's own fields, by each field's key.
 * Money in them is in the currency the file says. An email address or
 * a phone number is left out, as the file is about nobody.
 */
export const fieldValuesFileSchema = z.strictObject({
  currency: currencySchema,
  values: customValuesSchema,
});

const { status, eligibility, late, outcome } = viewFilterSchema.shape;

/** A saved view. It is of this programme, so it doesn't say so. */
export const viewsFileSchema = z
  .array(
    z.strictObject({
      name: viewInputSchema.shape.name,
      filter: z.strictObject({
        /** The round, by its place in the file, from 0. */
        round: z.int().min(0).optional(),
        /** A stage of that round. */
        stage: stageName.optional(),
        status,
        eligibility,
        late,
        outcome,
        label: labelName.optional(),
        /** Null for submissions with no owner. */
        owner: idSchema.nullable().optional(),
      }),
      sort: viewInputSchema.shape.sort,
      columns: viewInputSchema.shape.columns,
    }),
  )
  .max(MAX_FILE_VIEWS);

export type ViewsFile = z.infer<typeof viewsFileSchema>;
