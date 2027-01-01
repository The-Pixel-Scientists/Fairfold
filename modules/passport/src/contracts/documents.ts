// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The profile's documents. Each is of a kind the organisation names, and
// keeps every version it has had: a version's file and number never change,
// and the newest is the one in use. A version may run out on a day; a kind
// says how long one usually lasts and how long before the end to remind.

import { idSchema } from '@pixel-scientists/domain';
import { fileViewSchema } from '@pixel-scientists/domain/files';
import { z } from 'zod';

import { passportMessages, says } from './messages.ts';
import { dateSchema, line, paragraphs, timestampSchema, whole } from './schemas.ts';

export const MAX_DOCUMENTS = 300;
export const MAX_VERSIONS = 100;
export const MAX_KINDS = 60;

/**
 * The kinds Fairfold knows. A request that asks for one by its code is
 * matched to the organisation's own document whatever each side calls it.
 */
export const documentCodes = [
  'governing_document',
  'annual_accounts',
  'budget',
  'safeguarding_policy',
  'equality_policy',
  'data_protection_policy',
  'health_and_safety_policy',
  'complaints_policy',
  'conflicts_policy',
  'reserves_policy',
  'risk_register',
  'insurance_certificate',
  'bank_statement',
] as const;

export type DocumentCode = (typeof documentCodes)[number];

interface DefaultKind {
  readonly code: DocumentCode;
  readonly name: string;
  readonly needed: boolean;
  readonly lastsMonths: number | null;
}

/** What a new profile starts with. The organisation can rename, archive and add to them. */
export const defaultDocumentKinds: readonly DefaultKind[] = [
  { code: 'governing_document', name: 'Governing document', needed: true, lastsMonths: null },
  { code: 'annual_accounts', name: 'Annual accounts', needed: true, lastsMonths: null },
  { code: 'budget', name: 'Budget', needed: false, lastsMonths: 12 },
  { code: 'safeguarding_policy', name: 'Safeguarding policy', needed: true, lastsMonths: 12 },
  { code: 'equality_policy', name: 'Equality and diversity policy', needed: true, lastsMonths: 36 },
  {
    code: 'data_protection_policy',
    name: 'Data protection policy',
    needed: false,
    lastsMonths: 24,
  },
  {
    code: 'health_and_safety_policy',
    name: 'Health and safety policy',
    needed: false,
    lastsMonths: 24,
  },
  { code: 'complaints_policy', name: 'Complaints policy', needed: false, lastsMonths: 36 },
  {
    code: 'conflicts_policy',
    name: 'Conflicts of interest policy',
    needed: false,
    lastsMonths: 36,
  },
  { code: 'reserves_policy', name: 'Reserves policy', needed: false, lastsMonths: 12 },
  { code: 'risk_register', name: 'Risk register', needed: false, lastsMonths: 12 },
  { code: 'insurance_certificate', name: 'Insurance certificate', needed: true, lastsMonths: 12 },
  { code: 'bank_statement', name: 'Bank statement', needed: true, lastsMonths: 6 },
];

export const documentKindInputSchema = z.strictObject({
  name: line(100, passportMessages.kindName),
  guidance: paragraphs(500),
  needed: z.boolean(),
  lastsMonths: whole(1, 120, passportMessages.lasts).nullable(),
  remindDays: whole(1, 365, passportMessages.remind),
});

export type DocumentKindInput = z.infer<typeof documentKindInputSchema>;

export const documentKindUpdateSchema = documentKindInputSchema.extend({ archived: z.boolean() });

export type DocumentKindUpdate = z.infer<typeof documentKindUpdateSchema>;

export const documentKindSchema = z.strictObject({
  id: idSchema,
  code: z.enum(documentCodes).nullable(),
  name: z.string(),
  guidance: z.string().nullable(),
  needed: z.boolean(),
  lastsMonths: z.number().nullable(),
  remindDays: z.number(),
  archived: z.boolean(),
  updatedAt: timestampSchema,
});

export type DocumentKind = z.infer<typeof documentKindSchema>;

export const documentKindListSchema = z.strictObject({ kinds: z.array(documentKindSchema) });

/** Whether the version in use is good today, running out inside its kind's reminder, or past its day. */
export const documentStates = ['current', 'running_out', 'run_out'] as const;
export type DocumentState = (typeof documentStates)[number];

export const documentSummarySchema = z.strictObject({
  id: idSchema,
  kindId: idSchema,
  kindName: z.string(),
  title: z.string(),
  archived: z.boolean(),
  versionId: idSchema,
  number: z.number(),
  approvedOn: dateSchema.nullable(),
  expiresOn: dateSchema.nullable(),
  state: z.enum(documentStates),
});

export type DocumentSummary = z.infer<typeof documentSummarySchema>;

const versionFields = {
  fileId: idSchema,
  approvedOn: dateSchema.nullable(),
  /** Null works one out from how long this kind lasts, when that and the day it was approved are known. */
  expiresOn: dateSchema.nullable(),
  neverExpires: z.boolean(),
  note: paragraphs(500),
};

type Dates = { approvedOn: string | null; expiresOn: string | null };
const inOrder = ({ approvedOn, expiresOn }: Dates) =>
  approvedOn === null || expiresOn === null || expiresOn >= approvedOn;
const datesProblem = { ...says(passportMessages.dates), path: ['expiresOn'] };

export const documentVersionInputSchema = z
  .strictObject(versionFields)
  .refine(inOrder, datesProblem);

export type DocumentVersionInput = z.infer<typeof documentVersionInputSchema>;

export const documentInputSchema = z
  .strictObject({ kindId: idSchema, title: line(200, passportMessages.title), ...versionFields })
  .refine(inOrder, datesProblem);

export type DocumentInput = z.infer<typeof documentInputSchema>;

export const documentUpdateSchema = z.strictObject({
  kindId: idSchema,
  title: line(200, passportMessages.title),
  archived: z.boolean(),
});

export type DocumentUpdate = z.infer<typeof documentUpdateSchema>;

/** Putting right the day a version runs out. Its file and number stay as they are. */
export const versionExpirySchema = z.strictObject({ expiresOn: dateSchema.nullable() });

export const documentVersionSchema = z.strictObject({
  id: idSchema,
  number: z.number(),
  /** Null once the file has been erased. */
  file: fileViewSchema.nullable(),
  approvedOn: dateSchema.nullable(),
  expiresOn: dateSchema.nullable(),
  note: z.string().nullable(),
  addedBy: z.string().nullable(),
  addedAt: timestampSchema,
  updatedAt: timestampSchema,
});

export type DocumentVersion = z.infer<typeof documentVersionSchema>;

export const profileDocumentSchema = z.strictObject({
  ...documentSummarySchema.shape,
  /** Its title, kind and use. A version has its own. */
  updatedAt: timestampSchema,
  /** Newest first. */
  versions: z.array(documentVersionSchema),
  /** The funders each version has gone to. */
  sharedWith: z.array(
    z.strictObject({
      shareId: idSchema,
      funder: z.string(),
      number: z.number(),
      at: timestampSchema,
    }),
  ),
});

export type ProfileDocument = z.infer<typeof profileDocumentSchema>;
