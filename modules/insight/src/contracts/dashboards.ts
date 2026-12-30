// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Saved dashboards (issue 192): a named, ordered set of warehouse reports,
// each drawn as a headline figure, a chart, a heat map or a table. A dashboard keeps no figure: the
// console runs each report when the dashboard opens, as running one does
// (ADR 0032). Its owner sees it; so do the members of a team it is shared
// with, or everyone who reads reports. Only a team the owner is in can be
// chosen, and an equality monitoring report cannot be a tile, since its
// figures pass through the disclosure control one run at a time.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { insightMessages, says } from './messages.ts';
import { dashboardCharts, targetSchema } from './tiles.ts';

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
/** As HIDDEN, but a description may break lines. */
const HIDDEN_TEXT = /(?!\n)\p{Cc}|[\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;

/** The most reports one dashboard holds. */
export const MAX_DASHBOARD_TILES = 20;

/** The owner alone, one team, or everyone who reads reports. */
export const dashboardSharing = ['owner', 'team', 'everyone'] as const;

export type DashboardSharing = (typeof dashboardSharing)[number];

const tileInputSchema = z
  .strictObject({
    reportId: idSchema,
    chart: z.enum(dashboardCharts),
    /** What the figure is rated against. Only a headline figure has one. */
    target: targetSchema.nullable().default(null),
  })
  .refine(({ chart, target }) => target === null || chart === 'figure', {
    ...says(insightMessages.tileTarget),
    path: ['target'],
  });

export const dashboardInputSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .max(200)
      .refine((value) => !HIDDEN.test(value), says(insightMessages.hiddenCharacters))
      .refine((value) => value !== '', says(insightMessages.dashboardName)),
    description: z
      .string()
      .trim()
      .max(2000)
      .refine((value) => !HIDDEN_TEXT.test(value), says(insightMessages.hiddenCharacters))
      .nullable(),
    sharedWith: z.enum(dashboardSharing),
    teamId: idSchema.nullable(),
    tiles: z.array(tileInputSchema).max(MAX_DASHBOARD_TILES, says(insightMessages.tooManyTiles)),
  })
  .refine(({ sharedWith, teamId }) => (sharedWith === 'team') === (teamId !== null), {
    ...says(insightMessages.dashboardTeam),
    path: ['teamId'],
  });

/** What a caller sends: a tile's target may be left out. */
export type DashboardInput = z.input<typeof dashboardInputSchema>;

export const dashboardTileSchema = z.object({
  reportId: idSchema,
  /** The report's name now. */
  reportName: z.string(),
  chart: z.enum(dashboardCharts),
  target: targetSchema.nullable(),
  /** An archived report can no longer run, so its tile says so. */
  archived: z.boolean(),
});

const summaryShape = {
  id: idSchema,
  name: z.string(),
  description: z.string().nullable(),
  sharedWith: z.enum(dashboardSharing),
  teamId: idSchema.nullable(),
  /** The team's name, when it is shared with one. */
  teamName: z.string().nullable(),
  /** Whether the member reading it made it, so may change or remove it. */
  mine: z.boolean(),
  updatedAt: z.iso.datetime(),
};

export const dashboardSummarySchema = z.object({ ...summaryShape, tiles: z.int().min(0) });

export const dashboardSchema = z.object({ ...summaryShape, tiles: z.array(dashboardTileSchema) });

export type Dashboard = z.infer<typeof dashboardSchema>;

/** By name. */
export const dashboardListSchema = z.object({
  dashboards: z.array(dashboardSummarySchema),
  /** True when there are more than the list holds, so the page can say so. */
  truncated: z.boolean().optional(),
});

export type DashboardList = z.infer<typeof dashboardListSchema>;

/** The teams the member is in, which a dashboard may be shared with. */
export const dashboardTeamsSchema = z.object({
  teams: z.array(z.object({ id: idSchema, name: z.string() })),
});

export type DashboardTeams = z.infer<typeof dashboardTeamsSchema>;
