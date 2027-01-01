// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What a workspace adds to the open data (ADR 0086): its settings, its
// themes, where it puts places the lookup could not, the gaps it has noted
// and the views it has saved; with where the data comes from, which the
// operator sets.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { creditSchema, mapQuerySchema, yearSchema } from './facts.ts';
import { atlasMessages, says } from './messages.ts';
import { regionCodes } from './places.ts';
import {
  choice,
  cursorSchema,
  dateSchema,
  line,
  paragraphs,
  timestampSchema,
  whole,
} from './schemas.ts';

const count = z.number().int().min(0);
const MAX_MONEY = Number.MAX_SAFE_INTEGER;

export const settingsInputSchema = z.strictObject({
  years: whole(1, 20, atlasMessages.yearsShown),
  fewGrants: whole(0, 1000, atlasMessages.few),
  sizeEdges: z
    .array(whole(1, MAX_MONEY, atlasMessages.edge))
    .min(1)
    .max(12)
    .refine(
      (edges) => edges.every((edge, index) => index === 0 || edge > (edges[index - 1] ?? 0)),
      says(atlasMessages.edges),
    ),
  ownFunderId: idSchema.nullable(),
});
export type SettingsInput = z.infer<typeof settingsInputSchema>;

export const atlasSettingsSchema = z.strictObject({
  /** When they were last saved, or null where nobody has saved any. */
  updatedAt: timestampSchema.nullable(),
  years: count,
  fewGrants: count,
  sizeEdges: z.array(count),
  ownFunder: z.strictObject({ id: idSchema, name: z.string() }).nullable(),
  currency: z.string(),
});
export type AtlasSettings = z.infer<typeof atlasSettingsSchema>;

/** What a new workspace starts from, until it says otherwise. */
export const defaultSettings = {
  years: 5,
  fewGrants: 3,
  sizeEdges: [1_000_00, 10_000_00, 50_000_00, 100_000_00, 500_000_00, 1_000_000_00],
} as const;

const word = z
  .string()
  .trim()
  .max(60, says(atlasMessages.themeWord))
  .refine((value) => /[\p{L}\p{N}]/u.test(value), says(atlasMessages.themeWord))
  .refine((value) => !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value), {
    ...says(atlasMessages.hiddenCharacters),
  });

export const themeInputSchema = z.strictObject({
  name: line(100, atlasMessages.themeName),
  description: paragraphs(500),
  words: z.array(word).min(1, says(atlasMessages.themeWords)).max(40),
});
export type ThemeInput = z.infer<typeof themeInputSchema>;

export const themeUpdateSchema = z.strictObject({
  ...themeInputSchema.shape,
  archived: z.boolean(),
});
export type ThemeUpdate = z.infer<typeof themeUpdateSchema>;

export const themeSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  description: z.string().nullable(),
  words: z.array(z.string()),
  archived: z.boolean(),
  /** When it was last changed (ADR 0089). */
  updatedAt: timestampSchema,
  /** Open grants whose words match, over every year held. */
  grants: count,
});
export type Theme = z.infer<typeof themeSchema>;

export const themeListSchema = z.strictObject({ themes: z.array(themeSchema) });

export const stageInputSchema = z.strictObject({
  name: line(60, atlasMessages.stageName),
  closes: z.boolean(),
});
export type StageInput = z.infer<typeof stageInputSchema>;

export const stageUpdateSchema = z.strictObject({
  ...stageInputSchema.shape,
  archived: z.boolean(),
});
export type StageUpdate = z.infer<typeof stageUpdateSchema>;

export const stageSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  closes: z.boolean(),
  archived: z.boolean(),
  /** When it was last changed (ADR 0089). */
  updatedAt: timestampSchema,
  gaps: count,
});
export type Stage = z.infer<typeof stageSchema>;

export const stageListSchema = z.strictObject({ stages: z.array(stageSchema) });

/** A code, name or postcode district that the lookup cannot place. */
export const unplacedSchema = z.strictObject({
  /** The code, the name in lower case, or `postcode` and a district. */
  key: z.string(),
  name: z.string(),
  grants: count,
  /** Where staff said it belongs, or null. */
  place: z.string().nullable(),
  /** When they last said so, or 1970 where nobody has, so that the first answer is checked too (ADR 0089). */
  updatedAt: timestampSchema,
});
export type Unplaced = z.infer<typeof unplacedSchema>;

export const unplacedQuerySchema = z.strictObject({ cursor: cursorSchema.optional() });

export const unplacedListSchema = z.strictObject({
  places: z.array(unplacedSchema),
  nextCursor: cursorSchema.nullable(),
  /** Grants that say nothing about where they are, which nobody can place. */
  silent: count,
  /** The workspace's own grants, by postcode district. Null where Grants is off, and past page one. */
  own: z.strictObject({ places: z.array(unplacedSchema), silent: count }).nullable(),
});
export type UnplacedList = z.infer<typeof unplacedListSchema>;

export const placeChoiceSchema = z.strictObject({
  key: z.string().trim().min(1).max(200),
  /** Null takes the choice back. */
  place: choice(regionCodes, atlasMessages.place).nullable(),
});
export type PlaceChoice = z.infer<typeof placeChoiceSchema>;

export const leftOutReasons = ['no_id', 'no_funder', 'no_date', 'no_amount', 'too_old'] as const;
export type LeftOutReason = (typeof leftOutReasons)[number];

export const loadFailures = [
  'unavailable',
  'refused',
  'unreadable',
  'too_large',
  'too_few',
] as const;
export type LoadFailure = (typeof loadFailures)[number];

export const openSourceSchema = z.strictObject({
  id: idSchema,
  title: z.string(),
  credit: z.string(),
  licence: z.string(),
  licenceUrl: z.string(),
  /** The first award date kept, where the operator set one. */
  since: dateSchema.nullable(),
  /** Null before the first good load. */
  loadedAt: timestampSchema.nullable(),
  lastCheckedAt: timestampSchema.nullable(),
  lastFailure: z.enum(loadFailures).nullable(),
  grants: count,
  leftOut: z.array(z.strictObject({ reason: z.enum(leftOutReasons), grants: count })),
  /** The last few loads that finished, newest first. */
  loads: z.array(z.strictObject({ finishedAt: timestampSchema, grants: count })),
});
export type OpenSource = z.infer<typeof openSourceSchema>;

export const sourceListSchema = z.strictObject({
  sources: z.array(openSourceSchema),
  /** Licences that single publishers in a source ask for, with how many grants each covers. */
  licences: z.array(
    z.strictObject({ licence: z.string(), licenceUrl: z.string().nullable(), grants: count }),
  ),
});
export type SourceList = z.infer<typeof sourceListSchema>;

const about = {
  place: choice(regionCodes, atlasMessages.place).nullable(),
  themeId: idSchema.nullable(),
};

export const gapInputSchema = z
  .strictObject({
    title: line(200, atlasMessages.gapTitle),
    why: paragraphs(2000),
    ...about,
    from: z.number().int().min(1900).max(2199),
    to: z.number().int().min(1900).max(2199),
    ownerId: idSchema.nullable(),
    reviewOn: dateSchema.nullable(),
  })
  .refine(({ place, themeId }) => place !== null || themeId !== null, {
    ...says(atlasMessages.gapAbout),
    path: ['place'],
  })
  .refine(({ from, to }) => to >= from, { ...says(atlasMessages.years), path: ['to'] });
export type GapInput = z.infer<typeof gapInputSchema>;

export const gapUpdateSchema = z.strictObject({
  title: line(200, atlasMessages.gapTitle),
  why: paragraphs(2000),
  stageId: idSchema,
  ownerId: idSchema.nullable(),
  reviewOn: dateSchema.nullable(),
});
export type GapUpdate = z.infer<typeof gapUpdateSchema>;

const member = z.strictObject({ id: idSchema, name: z.string().nullable() });

export const gapSummarySchema = z.strictObject({
  id: idSchema,
  title: z.string(),
  place: z.string().nullable(),
  theme: z.strictObject({ id: idSchema, name: z.string() }).nullable(),
  stage: z.strictObject({ id: idSchema, name: z.string(), closes: z.boolean() }),
  owner: member.nullable(),
  reviewOn: dateSchema.nullable(),
  /** Whether that day has come and the gap is still open. */
  reviewDue: z.boolean(),
  notedAt: timestampSchema,
});
export type GapSummary = z.infer<typeof gapSummarySchema>;

export const gapStates = ['open', 'due', 'mine', 'closed'] as const;

export const gapsQuerySchema = z.strictObject({
  state: choice(gapStates, atlasMessages.status).optional(),
  stage: idSchema.optional(),
  cursor: cursorSchema.optional(),
});
export type GapsQuery = z.infer<typeof gapsQuerySchema>;

export const gapListSchema = z.strictObject({
  gaps: z.array(gapSummarySchema),
  nextCursor: cursorSchema.nullable(),
});
export type GapList = z.infer<typeof gapListSchema>;

const snapshot = z.strictObject({
  grants: count,
  amountMinor: count,
  ownGrants: count,
  ownAmountMinor: count,
});

export const gapNoteSchema = z.strictObject({
  id: idSchema,
  body: z.string(),
  by: z.string().nullable(),
  at: timestampSchema,
});
export type GapNote = z.infer<typeof gapNoteSchema>;

export const gapSchema = z.strictObject({
  ...gapSummarySchema.shape,
  /** When it last changed, which a save sends back (ADR 0089). */
  updatedAt: timestampSchema,
  why: z.string().nullable(),
  notedBy: z.string().nullable(),
  currency: z.string(),
  from: yearSchema,
  to: yearSchema,
  /** The figures on the day it was noted. */
  then: snapshot,
  /** The same place, theme and years in today's data, or null if the currency has changed. */
  now: snapshot.nullable(),
  /** The same place and theme over the years after those, where any have begun. */
  since: z.strictObject({ from: yearSchema, to: yearSchema, ...snapshot.shape }).nullable(),
  closedAt: timestampSchema.nullable(),
  notes: z.array(gapNoteSchema),
});
export type Gap = z.infer<typeof gapSchema>;

export const gapNoteInputSchema = z.strictObject({
  body: paragraphs(4000).refine((value) => value !== '', says(atlasMessages.note)),
});
export type GapNoteInput = z.infer<typeof gapNoteInputSchema>;

/** Who a gap can be given to. */
export const gapOwnersSchema = z.strictObject({ members: z.array(member) });

export const savedViewInputSchema = z.strictObject({
  name: line(100, atlasMessages.viewName),
  filters: mapQuerySchema,
  shared: z.boolean(),
});
export type SavedViewInput = z.infer<typeof savedViewInputSchema>;

export const savedViewSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  filters: mapQuerySchema,
  shared: z.boolean(),
  isMine: z.boolean(),
  /** Whoever saved it, or for a shared one whoever keeps the settings. */
  canRemove: z.boolean(),
  by: z.string().nullable(),
});
export type SavedView = z.infer<typeof savedViewSchema>;

export const savedViewListSchema = z.strictObject({ views: z.array(savedViewSchema) });

/** What needs somebody, for the tool's first page and for Home. */
export const atlasTodoSchema = z.strictObject({
  /** Sources whose last check failed. */
  failing: z.array(
    z.strictObject({ id: idSchema, title: z.string(), reason: z.enum(loadFailures) }),
  ),
  /** Sources with no good load in the last three days, failing or not. */
  stale: count,
  /** Codes and names nobody has placed, and the grants behind them. */
  unplaced: count,
  unplacedGrants: count,
  /** Open gaps whose day to look again has come. */
  gapsDue: count,
  /** Those of them given to the caller. */
  myGapsDue: count,
  openGaps: count,
});
export type AtlasTodo = z.infer<typeof atlasTodoSchema>;

/** What needs doing and the headline figures, for the tool's first page. */
export const overviewSchema = z.strictObject({
  /** False until somebody with the right sets the themes and stages up. */
  isSetUp: z.boolean(),
  /** Whether the operator has named any source. */
  hasSources: z.boolean(),
  currency: z.string(),
  from: yearSchema,
  to: yearSchema,
  grants: count,
  amountMinor: count,
  funders: count,
  hasOwn: z.boolean(),
  ownGrants: count,
  ownAmountMinor: count,
  todo: atlasTodoSchema,
  /** Every year shown, others' grants and the workspace's own. */
  years: z.array(
    z.strictObject({
      year: z.number().int(),
      name: z.string(),
      grants: count,
      amountMinor: count,
      ownAmountMinor: count,
    }),
  ),
  /** Places on the map by money, largest first. */
  places: z.array(
    z.strictObject({ place: z.string(), grants: count, amountMinor: count, ownAmountMinor: count }),
  ),
  /** Pairs of place and theme with the fewest grants from others, fewest first. */
  thinnest: z.array(
    z.strictObject({ place: z.string(), themeId: idSchema, theme: z.string(), grants: count }),
  ),
  credits: z.array(creditSchema),
});
export type Overview = z.infer<typeof overviewSchema>;
