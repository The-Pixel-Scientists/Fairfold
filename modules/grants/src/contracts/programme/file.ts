// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's set-up as a file, to copy it to another programme or another
// funder: its texts, its email templates, and each round with its stages,
// rubrics, forms, flow and reminders, with the labels, fields and saved
// views they need (./file-parts.ts). It holds no applications and names no
// person, so the file can travel. A round's opening and closing are
// wall-clock times, read in the zone of the funder that imports it.
// Importing makes a new draft programme; nothing in it is open to applicants
// until staff check it and open it. Every part added since the first files
// is optional, so an old file still imports.

import { idSchema } from '@pixel-scientists/domain';
import { LANGUAGE, catalogueParams } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { formDefinitionInputSchema } from '../forms/inputs.ts';
import { reportFormInputSchema } from '../reports/routes.ts';
import { programmeAreaInputSchema } from './area.ts';
import { programmeTermsInputSchema } from './terms.ts';
import { entryMessages, roundEntryFileSchema } from './entry.ts';
import {
  caseFileSchema,
  colleaguesFileSchema,
  fieldsFileSchema,
  fieldValuesFileSchema,
  flowFileSchema,
  labelsFileSchema,
  remindersFileSchema,
  stagesNamedIn,
  viewsFileSchema,
  votesFileSchema,
} from './file-parts.ts';
import { MAX_STAGES, programmeInputSchema, roundInputSchema, rubricInputSchema } from './inputs.ts';
import { reviewKindSchema } from './lists.ts';
import { programmeMessages } from './messages.ts';
import { line } from './text.ts';
import { emailTemplatesInputSchema } from './templates.ts';

/** The most rounds one file holds. A programme with more has its newest in the file. */
export const MAX_FILE_ROUNDS = 10;

/** The largest file the import route reads. */
export const PROGRAMME_FILE_MAX_BYTES = 4 * 1024 * 1024;

const stageFileSchema = z.strictObject({
  name: line(60, programmeMessages.stageName),
  /** The kind of review the stage holds. A file from before kinds existed holds assessments. */
  reviewKind: reviewKindSchema.default('assessment'),
  /** The rubric's criteria in order; none when the stage has no rubric. An import ignores any id. */
  criteria: rubricInputSchema.shape.criteria,
  /** Questions reviewers answer in words, in order. A file from before questions existed has none. */
  questions: rubricInputSchema.shape.questions,
  /** The day its reviews are due. Left out where it has none. */
  reviewsDueOn: rubricInputSchema.shape.reviewsDueOn,
  /** The funder's name for its own kind of review, which an import uses where it has none. */
  reviewKindName: line(60, programmeMessages.reviewKindName).optional(),
});

const roundFileSchema = z
  .strictObject({
    round: roundInputSchema,
    stages: z
      .array(stageFileSchema)
      .min(1)
      .max(MAX_STAGES)
      .superRefine((stages, context) => {
        const seen = new Set<string>();
        stages.forEach((stage, index) => {
          const name = stage.name.toLocaleLowerCase(LANGUAGE);
          if (seen.has(name)) {
            context.addIssue({
              code: 'custom',
              message: programmeMessages.stageNamesUnique,
              params: catalogueParams,
              path: [index, 'name'],
            });
          }
          seen.add(name);
        });
      }),
    /** Who can apply. A file from before this was kept leaves it out, and the round is open to every organisation. */
    entry: roundEntryFileSchema.optional(),
    /** The newest application form: published if there is one, otherwise the draft. */
    applicationForm: formDefinitionInputSchema.nullable(),
    /** The round's equality monitoring form, if it has one. */
    monitoringForm: formDefinitionInputSchema.nullable(),
    /** The round's own progress report form. Left out, reports ask the standard question. */
    reportForm: reportFormInputSchema.shape.definition.optional(),
    /** Left out where applications move freely between stages. */
    flow: flowFileSchema.optional(),
    /** Left out where nobody has saved any for the round. */
    reminders: remindersFileSchema.optional(),
    /** The round's reviewers, who can be found only in the organisation the file came from. */
    reviewers: colleaguesFileSchema.optional(),
    /** The round's community votes, without a ballot or a voter. */
    votes: votesFileSchema.optional(),
  })
  .superRefine(({ stages, flow }, context) => {
    const names = new Set(stages.map(({ name }) => name));
    if (flow === undefined || stagesNamedIn(flow).every((name) => names.has(name))) return;
    context.addIssue({
      code: 'custom',
      message: programmeMessages.fileStage,
      params: catalogueParams,
      path: ['flow'],
    });
  });

export const programmeFileSchema = z
  .strictObject({
    format: z.literal('programme-configuration'),
    formatVersion: z.literal(1),
    programme: programmeInputSchema.omit({ status: true }),
    emailTemplates: emailTemplatesInputSchema,
    /** Where the programme funds. Left out where nobody has said. */
    area: programmeAreaInputSchema.optional(),
    /** The standard terms its agreements start from. Left out where there are none. */
    terms: programmeTermsInputSchema.shape.terms.optional(),
    /** The business case, if whoever downloaded the file asked for it. */
    case: caseFileSchema.optional(),
    rounds: z.array(roundFileSchema).max(MAX_FILE_ROUNDS),
    /** The labels the programme's flow, views and submissions use. */
    labels: labelsFileSchema.optional(),
    /** The funder's own fields on applications and programmes, and any other the forms or flow use. */
    fields: fieldsFileSchema.optional(),
    /** What the programme holds in them, if whoever downloaded the file asked for it. */
    fieldValues: fieldValuesFileSchema.optional(),
    /** The saved views of this programme's submissions. */
    views: viewsFileSchema.optional(),
  })
  .superRefine(({ rounds, views }, context) => {
    rounds.forEach(({ entry }, index) => {
      const from = entry?.interestRound ?? null;
      if (from === null || (from !== index && from < rounds.length)) return;
      context.addIssue({
        code: 'custom',
        message: entryMessages.interestRound,
        params: catalogueParams,
        path: ['rounds', index, 'entry', 'interestRound'],
      });
    });
    (views ?? []).forEach(({ filter }, index) => {
      if (filter.round === undefined && filter.stage === undefined) return;
      const round = filter.round === undefined ? undefined : rounds[filter.round];
      const found =
        round !== undefined &&
        (filter.stage === undefined || round.stages.some(({ name }) => name === filter.stage));
      if (found) return;
      context.addIssue({
        code: 'custom',
        message: programmeMessages.fileStage,
        params: catalogueParams,
        path: ['views', index, 'filter'],
      });
    });
  });

export type ProgrammeFile = z.infer<typeof programmeFileSchema>;
export type ProgrammeFileInput = z.input<typeof programmeFileSchema>;

/**
 * What an import answers: the new programme's id and title, how many rounds
 * it holds, and what it left out and why, in words for whoever imported it.
 */
export const programmeImportSchema = z.object({
  id: idSchema,
  title: z.string(),
  rounds: z.int(),
  leftOut: z.array(z.string()),
});

export type ProgrammeImport = z.infer<typeof programmeImportSchema>;
