// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The profile as the organisation it describes keeps it: its details, the
// questions it adds itself, its people, its yearly figures and evidence of
// its bank account. The whole of it is one read, since a profile is small
// and every cap below keeps it so. Each part is saved on its own.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { documentSummarySchema } from './documents.ts';
import { passportMessages, says } from './messages.ts';
import {
  dateSchema,
  line,
  optionalLine,
  paragraphs,
  timestampSchema,
  whole,
  choice,
} from './schemas.ts';

export const MAX_PEOPLE = 200;
export const MAX_DETAILS = 50;
export const MAX_YEARS = 20;
export const MAX_ACCOUNTS = 10;

const email = z
  .string()
  .trim()
  .max(254)
  .refine((value) => value === '' || /^[^\s@]+@[^\s@]+$/.test(value), says(passportMessages.email));

const website = optionalLine(300).refine((value) => {
  if (value === '') return true;
  const url = URL.parse(value);
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
}, says(passportMessages.website));

const country = z.string().regex(/^[A-Z]{2}$/, says(passportMessages.country));

export const profileInputSchema = z.strictObject({
  name: line(200, passportMessages.name),
  otherName: optionalLine(200),
  /** The organisation's own word for what it is, such as "Charitable incorporated organisation". */
  legalForm: optionalLine(100),
  charityNumber: optionalLine(20),
  companyNumber: optionalLine(20),
  foundedOn: dateSchema.nullable(),
  purpose: paragraphs(2000),
  activities: paragraphs(4000),
  beneficiaries: paragraphs(2000),
  worksIn: optionalLine(500),
  email: email,
  phone: optionalLine(40),
  website: website,
  addressLine1: optionalLine(100),
  addressLine2: optionalLine(100),
  town: optionalLine(60),
  postcode: optionalLine(12),
  country,
});

export type ProfileInput = z.infer<typeof profileInputSchema>;

/** Starting a profile takes a name. The rest is filled in as it is found. */
export const startProfileSchema = z.strictObject({ name: line(200, passportMessages.name) });

const nullableText = z.string().nullable();

export const profileDetailsSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  otherName: nullableText,
  legalForm: nullableText,
  charityNumber: nullableText,
  companyNumber: nullableText,
  foundedOn: dateSchema.nullable(),
  purpose: nullableText,
  activities: nullableText,
  beneficiaries: nullableText,
  worksIn: nullableText,
  email: nullableText,
  phone: nullableText,
  website: nullableText,
  addressLine1: nullableText,
  addressLine2: nullableText,
  town: nullableText,
  postcode: nullableText,
  country: z.string(),
  /** When somebody last said everything here is right. */
  confirmedAt: timestampSchema.nullable(),
  updatedAt: timestampSchema,
});

export type ProfileDetails = z.infer<typeof profileDetailsSchema>;

export const extraDetailInputSchema = z.strictObject({
  label: line(150, passportMessages.detailLabel),
  answer: paragraphs(4000),
});

export type ExtraDetailInput = z.infer<typeof extraDetailInputSchema>;

export const extraDetailSchema = z.strictObject({
  id: idSchema,
  label: z.string(),
  answer: nullableText,
  updatedAt: timestampSchema,
});

export type ExtraDetail = z.infer<typeof extraDetailSchema>;

/** Offered when adding somebody. Any other word is as good. */
export const suggestedProfileRoles = [
  'Chair',
  'Treasurer',
  'Secretary',
  'Trustee',
  'Chief executive',
  'Finance lead',
  'Safeguarding lead',
  'Data protection lead',
] as const;

const seat = {
  role: line(100, passportMessages.role),
  isTrustee: z.boolean(),
  /** Whom a funder should talk to. One person at a time. */
  isMainContact: z.boolean(),
  /** Whether they may sign an agreement for the organisation. */
  isSignatory: z.boolean(),
  startedOn: dateSchema.nullable(),
  endedOn: dateSchema.nullable(),
};

type Term = { startedOn: string | null; endedOn: string | null };
/** ISO dates compare as text. */
const inOrder = ({ startedOn, endedOn }: Term) =>
  startedOn === null || endedOn === null || endedOn >= startedOn;
const termProblem = { ...says(passportMessages.term), path: ['endedOn'] };

/** Somebody not on record yet. Their name and address go in the shared record, not here. */
export const newPersonSchema = z.strictObject({
  givenName: line(100, passportMessages.givenName),
  familyName: line(100, passportMessages.familyName),
  email: email.refine((value) => value !== '', says(passportMessages.email)),
});

export const profilePersonInputSchema = z
  .strictObject({ personId: idSchema.nullable(), newPerson: newPersonSchema.nullable(), ...seat })
  .refine(({ personId, newPerson }) => personId !== null || newPerson !== null, {
    ...says(passportMessages.person),
    path: ['personId'],
  })
  .refine(({ personId, newPerson }) => personId === null || newPerson === null, {
    ...says(passportMessages.personOrNew),
    path: ['personId'],
  })
  .refine(inOrder, termProblem);

export type ProfilePersonInput = z.infer<typeof profilePersonInputSchema>;

export const profilePersonUpdateSchema = z.strictObject(seat).refine(inOrder, termProblem);

export type ProfilePersonUpdate = z.infer<typeof profilePersonUpdateSchema>;

export const profilePersonSchema = z.strictObject({
  id: idSchema,
  personId: idSchema,
  /** Null for a person with no name on record, or whose record was erased. */
  name: nullableText,
  role: z.string(),
  isTrustee: z.boolean(),
  isMainContact: z.boolean(),
  isSignatory: z.boolean(),
  startedOn: dateSchema.nullable(),
  endedOn: dateSchema.nullable(),
  updatedAt: timestampSchema,
});

export type ProfilePerson = z.infer<typeof profilePersonSchema>;

export const accountsChecks = ['audited', 'examined', 'not_checked'] as const;
export type AccountsCheck = (typeof accountsChecks)[number];

const MAX_MONEY = Number.MAX_SAFE_INTEGER;
const count = (max: number) => whole(0, max, passportMessages.count).nullable();

export const profileYearInputSchema = z.strictObject({
  endedOn: dateSchema,
  incomeMinor: whole(0, MAX_MONEY, passportMessages.money),
  spendingMinor: whole(0, MAX_MONEY, passportMessages.money),
  /** What is held that no funder has tied to a purpose. It can be below nothing. */
  reservesMinor: whole(-MAX_MONEY, MAX_MONEY, passportMessages.reserves).nullable(),
  employees: count(1_000_000),
  volunteers: count(10_000_000),
  accountsChecked: choice(accountsChecks, passportMessages.checked),
  documentId: idSchema.nullable(),
});

export type ProfileYearInput = z.infer<typeof profileYearInputSchema>;

export const profileYearSchema = z.strictObject({
  id: idSchema,
  endedOn: dateSchema,
  currency: z.string(),
  incomeMinor: z.number(),
  spendingMinor: z.number(),
  reservesMinor: z.number().nullable(),
  employees: z.number().nullable(),
  volunteers: z.number().nullable(),
  accountsChecked: z.enum(accountsChecks),
  documentId: idSchema.nullable(),
  updatedAt: timestampSchema,
});

export type ProfileYear = z.infer<typeof profileYearSchema>;

export const bankEvidenceInputSchema = z.strictObject({
  accountName: line(140, passportMessages.accountName),
  bankName: line(100, passportMessages.bankName),
  /** Never the whole number: Payments is the only tool that holds one (ADR 0043). */
  lastFour: z
    .string()
    .trim()
    .regex(/^\d{4}$/, says(passportMessages.lastFour)),
  documentId: idSchema.nullable(),
});

export type BankEvidenceInput = z.infer<typeof bankEvidenceInputSchema>;

export const bankEvidenceSchema = z.strictObject({
  id: idSchema,
  accountName: z.string(),
  bankName: z.string(),
  lastFour: z.string(),
  documentId: idSchema.nullable(),
  updatedAt: timestampSchema,
});

export type BankEvidence = z.infer<typeof bankEvidenceSchema>;

/** What the landing page lists as needing somebody, most pressing first. */
export const todoKinds = [
  'share_waiting',
  'document_run_out',
  'document_running_out',
  'document_missing',
  'details_missing',
  'no_main_contact',
  'no_trustee',
  'no_figures',
  'figures_old',
  'no_bank',
  'not_confirmed',
] as const;

export type TodoKind = (typeof todoKinds)[number];

export const todoSchema = z.strictObject({
  kind: z.enum(todoKinds),
  /** The document, kind of document or share it is about. */
  id: idSchema.nullable(),
  /** What that is called: a title, a kind's name or a funder's name. */
  name: nullableText,
  /** The day it runs out, closes or was last confirmed. */
  on: dateSchema.nullable(),
});

export type Todo = z.infer<typeof todoSchema>;

export const organisationProfileSchema = z.strictObject({
  /** Null until somebody starts one. */
  details: profileDetailsSchema.nullable(),
  extraDetails: z.array(extraDetailSchema),
  people: z.array(profilePersonSchema),
  documents: z.array(documentSummarySchema),
  years: z.array(profileYearSchema),
  bankAccounts: z.array(bankEvidenceSchema),
  todo: z.array(todoSchema),
  /** The currency new figures are in. */
  currency: z.string(),
  /** Of the parts a funder usually asks for, how many are done. */
  ready: z.strictObject({ done: z.number(), of: z.number() }),
});

export type OrganisationProfile = z.infer<typeof organisationProfileSchema>;
