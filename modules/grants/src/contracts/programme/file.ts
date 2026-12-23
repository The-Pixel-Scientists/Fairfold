// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A programme's set-up as a file, to copy it to another programme or another
// funder: its texts, its email templates, and each round with its stages,
// rubrics, application form and equality monitoring form. It holds no ids,
// no applications and nothing about any person, so the file can travel. A
// round's opening and closing are wall-clock times, read in the zone of the
// funder that imports it. Importing makes a new draft programme; nothing in
// it is open to applicants until staff check it and open it.

import { idSchema } from '@pixel-scientists/domain';
import { LANGUAGE, catalogueParams } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { formDefinitionInputSchema } from '../forms/inputs.ts';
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
  /** The funder's name for its own kind of review, which an import uses where it has none. */
  reviewKindName: line(60, programmeMessages.reviewKindName).optional(),
});

const roundFileSchema = z.strictObject({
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
  /** The newest application form: published if there is one, otherwise the draft. */
  applicationForm: formDefinitionInputSchema.nullable(),
  /** The round's equality monitoring form, if it has one. */
  monitoringForm: formDefinitionInputSchema.nullable(),
});

export const programmeFileSchema = z.strictObject({
  format: z.literal('programme-configuration'),
  formatVersion: z.literal(1),
  programme: programmeInputSchema.omit({ status: true }),
  emailTemplates: emailTemplatesInputSchema,
  rounds: z.array(roundFileSchema).max(MAX_FILE_ROUNDS),
});

export type ProgrammeFile = z.infer<typeof programmeFileSchema>;
export type ProgrammeFileInput = z.input<typeof programmeFileSchema>;

/** What an import answers: the new programme's id and title, and how many rounds it holds. */
export const programmeImportSchema = z.object({
  id: idSchema,
  title: z.string(),
  rounds: z.int(),
});

export type ProgrammeImport = z.infer<typeof programmeImportSchema>;
