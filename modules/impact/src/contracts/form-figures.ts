// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the answers to one of the organisation's own forms come to for the
// indicators its questions ask for. A survey asks "How many hours did you
// volunteer?", and its answers over a period are a result: added up, or
// averaged. Nothing counts by itself, as nothing from a grantee's report
// does: a member chooses the dates, sees the figure and records it, and the
// server works it out again from the answers as it records it.
//
// Only answers staff may read are counted, from responses not marked as
// spam, and from people with a place where the form has a waiting list.
// Reading or recording these takes the permission to read the form's
// responses as well as Impact's own, because a figure over one response is
// that person's answer.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { indicatorAggregations, indicatorUnits } from './frameworks.ts';
import { impactMessages, says } from './messages.ts';
import { dateSchema, itemIdSchema, paragraphs, periodInOrder, periodShape } from './schemas.ts';

/** The most results listed, the latest first; the framework's page has the rest. */
export const MAX_FORM_RESULTS = 50;

/** How answers become one figure. */
export const formFigureRules = ['total', 'average'] as const;

export type FormFigureRule = (typeof formFigureRules)[number];

/** A form's figures between two days, both counted, in the organisation's time zone; without them, so far. */
export const formFiguresQuerySchema = z
  .strictObject({
    formId: idSchema,
    from: dateSchema.optional(),
    to: dateSchema.optional(),
  })
  .refine(({ from, to }) => from === undefined || to === undefined || from <= to, {
    ...says(impactMessages.periodOrder),
    path: ['to'],
  });

export type FormFiguresQuery = z.infer<typeof formFiguresQuerySchema>;

export const formFiguresSchema = z.object({
  /** The form's title. */
  title: z.string(),
  /** Whether the form had more responses than are added up at once, so the figures are of the newest. */
  more: z.boolean(),
  /** The indicators the form asks for, in frameworks nobody has archived. */
  indicators: z.array(
    z.object({
      frameworkId: idSchema,
      framework: z.string(),
      indicatorId: itemIdSchema,
      name: z.string(),
      unit: z.enum(indicatorUnits),
      unitLabel: z.string(),
      aggregation: z.enum(indicatorAggregations),
      /** The question, as the form's newest version asking it words it. */
      question: z.string(),
      answered: z.int().min(0),
      /** Null when nobody answered. */
      total: z.number().nullable(),
      average: z.number().nullable(),
    }),
  ),
  /** What was recorded from this form, latest period first. */
  results: z.array(
    z.object({
      id: idSchema,
      frameworkId: idSchema,
      indicatorId: itemIdSchema,
      periodStart: dateSchema,
      periodEnd: dateSchema,
      value: z.number(),
    }),
  ),
  /** Results past the first MAX_FORM_RESULTS. */
  moreResults: z.int().min(0),
});

export type FormFigures = z.infer<typeof formFiguresSchema>;

export const formFigureInputSchema = z
  .strictObject({
    formId: idSchema,
    indicatorId: itemIdSchema,
    programmeId: idSchema.nullable(),
    ...periodShape,
    rule: z.enum(formFigureRules),
    note: paragraphs(2000),
  })
  .refine(periodInOrder, { ...says(impactMessages.periodOrder), path: ['periodEnd'] });

export type FormFigureInput = z.infer<typeof formFigureInputSchema>;
