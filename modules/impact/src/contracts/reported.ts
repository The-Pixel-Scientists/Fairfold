// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Figures a grantee reports against its indicators, from the portal. A
// grantee whose award is released reports for the indicators its
// programme has a target for, over a period, with a note and evidence
// files. Staff accept a figure, which records it as a result from a
// grantee's report, or send back a question, which the grantee answers by
// changing the figure and sending it again. An accepted figure never
// changes; staff correct its result instead.
//
// A figure also arrives when a progress report asks for an indicator and the
// grantee sends it (#397): it names the report, and covers the period the
// report does. From then on it is reviewed as any other.
//
// Like a result, a figure is a total about the funded work and names no
// party; its note and the question must not name a person either.

import { idSchema } from '@pixel-scientists/domain';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { figureSchema } from './figures.ts';
import { measureShape } from './frameworks.ts';
import { impactMessages, says } from './messages.ts';
import {
  cursorSchema,
  itemIdSchema,
  paragraphs,
  periodInOrder,
  periodShape,
  timestampSchema,
} from './schemas.ts';

export const reportedStates = ['submitted', 'queried', 'accepted'] as const;

export type ReportedState = (typeof reportedStates)[number];

/** Evidence files a figure may carry. */
export const MAX_FIGURE_EVIDENCE = 10;

/** A new figure: the indicator and period, which never change, with the figure and a note. */
export const reportedFigureInputSchema = z
  .strictObject({
    frameworkId: idSchema,
    indicatorId: itemIdSchema,
    ...periodShape,
    value: figureSchema,
    note: paragraphs(2000),
  })
  .refine(periodInOrder, { ...says(impactMessages.periodOrder), path: ['periodEnd'] });

export type ReportedFigureInput = z.infer<typeof reportedFigureInputSchema>;

/** A changed figure, sent again: the indicator and period stay. */
export const reportedFigureUpdateSchema = z.strictObject({
  value: figureSchema,
  note: paragraphs(2000),
});

export type ReportedFigureUpdate = z.infer<typeof reportedFigureUpdateSchema>;

export const reportedFigureSchema = z.object({
  id: idSchema,
  frameworkId: idSchema,
  indicatorId: itemIdSchema,
  applicationId: idSchema,
  programmeId: idSchema,
  /** The progress report whose question it answers, and what that report is called; null for a figure sent on its own. */
  reportId: idSchema.nullable(),
  report: z.string().nullable(),
  ...periodShape,
  value: z.number(),
  note: z.string(),
  state: z.enum(reportedStates),
  /** What staff asked when they sent it back; empty until they do. */
  question: z.string(),
  /** The result it was accepted as, until staff remove that result. */
  resultId: idSchema.nullable(),
  evidence: z.array(fileViewSchema),
  reportedAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type ReportedFigure = z.infer<typeof reportedFigureSchema>;

/** An indicator the grantee reports against, with the targets its programme has for it. */
export const reportableIndicatorSchema = z.object({
  frameworkId: idSchema,
  id: itemIdSchema,
  name: z.string(),
  outcome: z.string(),
  ...measureShape,
  targets: z.array(z.object({ ...periodShape, value: z.number() })),
});

export type ReportableIndicator = z.infer<typeof reportableIndicatorSchema>;

/** What the portal's figures page shows: the indicators and the grantee's figures, latest first. */
export const applicantFiguresSchema = z.object({
  indicators: z.array(reportableIndicatorSchema),
  figures: z.array(reportedFigureSchema),
  /** Closed awards take no more figures. */
  closed: z.boolean(),
});

export type ApplicantFigures = z.infer<typeof applicantFiguresSchema>;

/** Staff's list of a framework's reported figures, waiting first. */
/** The figures a framework's list shows (#291): one state, or `open` for those waiting on someone. */
export const reportedShows = [...reportedStates, 'open'] as const;

export type ReportedShow = (typeof reportedShows)[number];

/** The figures a page of the list holds. */
export const FIGURES_PAGE_SIZE = 25;

export const reportedFigureQuerySchema = z.strictObject({
  frameworkId: idSchema,
  /** Left out, every figure. */
  state: z.enum(reportedShows).optional(),
  /** Where the next page starts, from the last page's nextCursor. */
  cursor: cursorSchema.optional(),
});

export type ReportedFigureQuery = z.infer<typeof reportedFigureQuerySchema>;

export const reportedFigureListSchema = z.object({
  /** Latest period first, a page at a time. */
  figures: z.array(
    reportedFigureSchema.extend({
      /** The grant's reference and the organisation or person it was made by, through grants. */
      grant: z.string(),
      /**
       * The grant's other figures for the same indicator whose dates overlap
       * a figure still to be accepted, so nobody counts the same work twice.
       */
      overlaps: z.array(z.object({ ...periodShape, value: z.number(), accepted: z.boolean() })),
    }),
  ),
  /** How many of the framework's figures are in each state, whatever the page shows (#291). */
  counts: z
    .object({ submitted: z.int(), queried: z.int(), accepted: z.int() })
    .default({ submitted: 0, queried: 0, accepted: 0 }),
  nextCursor: cursorSchema.nullable().default(null),
});

export type ReportedFigureList = z.infer<typeof reportedFigureListSchema>;

/** One grant's figures, across every framework, for its page in Grants (#275). */
export const grantFiguresQuerySchema = z.strictObject({ applicationId: idSchema });

export type GrantFiguresQuery = z.infer<typeof grantFiguresQuerySchema>;

export const grantFiguresSchema = z.object({
  /** Latest period first; at most the most staff's list holds. */
  figures: z.array(
    reportedFigureSchema.omit({ evidence: true }).extend({
      evidenceCount: z.int().min(0),
      framework: z.object({ id: idSchema, name: z.string() }),
      indicator: z.object({
        name: z.string(),
        ...measureShape,
      }),
    }),
  ),
});

export type GrantFigures = z.infer<typeof grantFiguresSchema>;

/** Staff's question, sent back with the figure. */
export const figureQuestionSchema = z.strictObject({
  question: paragraphs(2000).refine((value) => value !== '', says(impactMessages.question)),
});

export type FigureQuestion = z.infer<typeof figureQuestionSchema>;
