// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the map and its table say (ADR 0086). One set of filters serves every
// page. A year is the calendar year a financial year starts in, and its name
// comes with it. Amounts are in the workspace's own currency: a grant in any
// other is counted and not added up.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { atlasMessages, says } from './messages.ts';
import { PLACE_UNKNOWN, regionCodes } from './places.ts';
import { choice, cursorSchema, dateSchema, optionalLine, timestampSchema } from './schemas.ts';

/** What the facts can be broken down by. */
export const dimensions = ['place', 'theme', 'funder', 'size', 'year'] as const;
export type Dimension = (typeof dimensions)[number];

const year = z.coerce.number().int().min(1900).max(2199);

const places = [...regionCodes, PLACE_UNKNOWN] as const;

/** Choices every page of the map understands, as they stand in its address. */
export const mapFilters = {
  from: year.optional(),
  to: year.optional(),
  place: choice(places, atlasMessages.place).optional(),
  theme: idSchema.optional(),
  funder: idSchema.optional(),
  /** Which size of grant, counted from 0 for the smallest. */
  size: z.coerce.number().int().min(0).max(12).optional(),
};

type Years = { from?: number | undefined; to?: number | undefined };
const inOrder = ({ from, to }: Years) => from === undefined || to === undefined || to >= from;
const yearsProblem = { ...says(atlasMessages.years), path: ['to'] };

export const mapQuerySchema = z.strictObject(mapFilters).refine(inOrder, yearsProblem);
export type MapQuery = z.infer<typeof mapQuerySchema>;

/** A page that shows every place and theme takes only the years. */
export const yearsQuerySchema = z
  .strictObject({ from: mapFilters.from, to: mapFilters.to })
  .refine(inOrder, yearsProblem);
export type YearsQuery = z.infer<typeof yearsQuerySchema>;

export const factsQuerySchema = z
  .strictObject({ ...mapFilters, by: choice(dimensions, atlasMessages.status) })
  .refine(inOrder, yearsProblem);
export type FactsQuery = z.infer<typeof factsQuerySchema>;

/** What a page of the map keeps in its own address: its choices, and which table it shows. */
export const mapViewSchema = z
  .strictObject({ ...mapFilters, by: z.enum(dimensions).optional() })
  .refine(inOrder, yearsProblem);
export type MapView = z.infer<typeof mapViewSchema>;

const count = z.number().int().min(0);

/** Others' grants from open data beside the workspace's own, never added together. */
export const figuresSchema = z.strictObject({
  grants: count,
  amountMinor: count,
  ownGrants: count,
  ownAmountMinor: count,
});
export type Figures = z.infer<typeof figuresSchema>;

export const factRowSchema = z.strictObject({
  /** The place's code, the theme's or funder's id, the size's number or the year. */
  key: z.string(),
  label: z.string(),
  ...figuresSchema.shape,
});
export type FactRow = z.infer<typeof factRowSchema>;

export const creditSchema = z.strictObject({
  title: z.string(),
  credit: z.string(),
  licence: z.string(),
  licenceUrl: z.string(),
  /** When the copy shown was loaded. */
  loadedAt: timestampSchema,
});
export type Credit = z.infer<typeof creditSchema>;

export const yearSchema = z.strictObject({
  year: z.number().int(),
  /** Such as 2025/26, or 2025 where the financial year is the calendar year. */
  name: z.string(),
});

export const factsSchema = z.strictObject({
  by: z.enum(dimensions),
  rows: z.array(factRowSchema),
  /** Rows there was no room for: a list of funders shows its 100 largest. */
  moreRows: count,
  total: figuresSchema,
  currency: z.string(),
  from: yearSchema,
  to: yearSchema,
  /** Grants from others in another currency: counted above, and in no amount. */
  otherCurrency: count,
  /** The same for the workspace's own. */
  ownOtherCurrency: count,
  /** False where the workspace's own grants are not here to compare. */
  hasOwn: z.boolean(),
  credits: z.array(creditSchema),
});
export type Facts = z.infer<typeof factsSchema>;

/** The table as a CSV file, with each source's credit and licence under it. */
export const factsFileSchema = z.strictObject({ name: z.string(), csv: z.string() });
export type FactsFile = z.infer<typeof factsFileSchema>;

export const gapCellSchema = z.strictObject({
  place: z.string(),
  themeId: idSchema,
  grants: count,
  amountMinor: count,
  ownGrants: count,
  /** An open gap already noted for this place and theme. */
  gapId: idSchema.nullable(),
});
export type GapCell = z.infer<typeof gapCellSchema>;

/** Every place on the map against every theme. */
export const gapGridSchema = z.strictObject({
  themes: z.array(z.strictObject({ id: idSchema, name: z.string() })),
  cells: z.array(gapCellSchema),
  /** This many grants or fewer counts as thin. */
  few: count,
  currency: z.string(),
  from: yearSchema,
  to: yearSchema,
  hasOwn: z.boolean(),
  credits: z.array(creditSchema),
});
export type GapGrid = z.infer<typeof gapGridSchema>;

export const openGrantSummarySchema = z.strictObject({
  id: idSchema,
  title: z.string().nullable(),
  funderId: idSchema,
  funder: z.string(),
  /** Null for a grant to an individual, whom nobody names. */
  recipient: z.string().nullable(),
  toIndividual: z.boolean(),
  amountMinor: count,
  currency: z.string(),
  awardedOn: dateSchema,
  /** A place's code, or null where nobody knows. */
  place: z.string().nullable(),
  placeName: z.string().nullable(),
});
export type OpenGrantSummary = z.infer<typeof openGrantSummarySchema>;

export const grantsQuerySchema = z
  .strictObject({
    ...mapFilters,
    /** Words in what the grant is for, or part of a recipient's name. */
    search: optionalLine(100).optional(),
    cursor: cursorSchema.optional(),
  })
  .refine(inOrder, yearsProblem);
export type GrantsQuery = z.infer<typeof grantsQuerySchema>;

export const grantListSchema = z.strictObject({
  grants: z.array(openGrantSummarySchema),
  nextCursor: cursorSchema.nullable(),
  from: yearSchema,
  to: yearSchema,
  credits: z.array(creditSchema),
});
export type GrantList = z.infer<typeof grantListSchema>;

export const openGrantSchema = z.strictObject({
  ...openGrantSummarySchema.shape,
  /** The publisher's own id for it. */
  reference: z.string(),
  description: z.string().nullable(),
  programme: z.string().nullable(),
  subjects: z.string().nullable(),
  /** Where the work happens, where the recipient is based, or staff's own choice. */
  placedBy: z.enum(['delivery', 'recipient', 'staff']).nullable(),
  /** Themes of the workspace whose words it uses. */
  themes: z.array(z.strictObject({ id: idSchema, name: z.string() })),
  source: creditSchema,
  publisher: z.string().nullable(),
  /** Other grants on record to the same recipient, newest first. */
  others: z.array(openGrantSummarySchema),
});
export type OpenGrant = z.infer<typeof openGrantSchema>;

export const funderSorts = ['amount', 'grants', 'name'] as const;

export const fundersQuerySchema = z
  .strictObject({
    ...mapFilters,
    search: optionalLine(100).optional(),
    sort: choice(funderSorts, atlasMessages.status).optional(),
    cursor: cursorSchema.optional(),
  })
  .refine(inOrder, yearsProblem);
export type FundersQuery = z.infer<typeof fundersQuerySchema>;

export const funderSummarySchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  grants: count,
  amountMinor: count,
  lastAwardedOn: dateSchema,
  /** Whether this is the workspace itself. */
  isOwn: z.boolean(),
});
export type FunderSummary = z.infer<typeof funderSummarySchema>;

export const funderListSchema = z.strictObject({
  funders: z.array(funderSummarySchema),
  nextCursor: cursorSchema.nullable(),
  currency: z.string(),
  from: yearSchema,
  to: yearSchema,
  credits: z.array(creditSchema),
});
export type FunderList = z.infer<typeof funderListSchema>;

const share = z.strictObject({
  key: z.string(),
  label: z.string(),
  grants: count,
  amountMinor: count,
});

/** A funder's record across every year held, not only the ones a page shows. */
export const funderSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  reference: z.string(),
  isOwn: z.boolean(),
  currency: z.string(),
  grants: count,
  amountMinor: count,
  otherCurrency: count,
  /** The middle grant by size, in the workspace's currency. */
  typicalMinor: count.nullable(),
  firstAwardedOn: dateSchema.nullable(),
  lastAwardedOn: dateSchema.nullable(),
  years: z.array(share),
  places: z.array(share),
  themes: z.array(share),
  sizes: z.array(share),
  recent: z.array(openGrantSummarySchema),
  credits: z.array(creditSchema),
});
export type Funder = z.infer<typeof funderSchema>;
