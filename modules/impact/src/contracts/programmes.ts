// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The programmes a target or a result may be for. They are grants' records:
// impact keeps a programme's id alone, and the server reads the titles
// through grants (ADR 0016). Anyone who may read outcomes may read the
// list, so a target or result can say which programme it is for by name. A
// funder with no programmes gets an empty list, and every target and result
// is then for the funder as a whole.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { indicatorUnits } from './frameworks.ts';
import { itemIdSchema } from './schemas.ts';

/** By title. */
export const programmeChoiceListSchema = z.object({
  programmes: z.array(z.object({ id: idSchema, title: z.string() })),
});

/** The progress reports a grant has sent, for saying which one a figure came from; the latest due first. */
export const reportChoiceListSchema = z.object({
  reports: z.array(z.object({ id: idSchema, title: z.string(), dueOn: z.iso.date() })),
});

/** The grant whose sent reports are listed. */
export const reportChoiceQuerySchema = z.strictObject({ applicationId: idSchema });

export type ReportChoiceQuery = z.infer<typeof reportChoiceQuerySchema>;

export type ReportChoiceList = z.infer<typeof reportChoiceListSchema>;

export type ProgrammeChoiceList = z.infer<typeof programmeChoiceListSchema>;

/** The indicators a progress report form can ask for: every one in a framework that is not archived, by framework. */
export const askableIndicatorListSchema = z.object({
  indicators: z.array(
    z.object({
      frameworkId: idSchema,
      framework: z.string(),
      indicatorId: itemIdSchema,
      name: z.string(),
      unit: z.enum(indicatorUnits),
      unitLabel: z.string(),
    }),
  ),
});

export type AskableIndicatorList = z.infer<typeof askableIndicatorListSchema>;
