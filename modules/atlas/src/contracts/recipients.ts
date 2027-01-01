// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Who else funds an organisation (issue 877, ADR 0132). A published grant is
// this organisation's where the funder gave a charity or company number that
// is on its record, or where a colleague has said so. A recipient of the same
// name is only suggested, and is in no figure until then. The server and the
// loader both read numbers and names with the functions here, so that the two
// sides are always written the same way.

import { idSchema } from '@pixel-scientists/domain';
import { z } from 'zod';

import { creditSchema, openGrantSummarySchema } from './facts.ts';
import { cursorSchema, dateSchema, timestampSchema } from './schemas.ts';

const CHARITY = /^(?:[1-9][0-9]{5}|1[0-9]{6})$/;
const SCOTTISH = /^SC[0-9]{6}$/;
const NORTHERN_IRISH = /^NIC[0-9]{6}$/;
const COMPANY = /^(?:[0-9]{8}|[A-Z]{2}[0-9]{6}|R[0-9]{7})$/;

const compact = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]+/g, '');

/**
 * A charity number with its register in front, such as GB-CHC-1234567, or null
 * for anything that is not plainly one. Six digits that start with a 1 could
 * be from either of two registers unless `register` says which.
 */
export function charityId(
  value: string,
  register: 'GB-CHC' | 'GB-SC' | 'GB-NIC' | null = null,
): string | null {
  const number = compact(value);
  if (SCOTTISH.test(number) && (register === null || register === 'GB-SC')) {
    return `GB-SC-${number}`;
  }
  if (register === 'GB-SC') return /^[0-9]{6}$/.test(number) ? `GB-SC-SC${number}` : null;
  if (NORTHERN_IRISH.test(number) && register !== 'GB-CHC') return `GB-NIC-${number.slice(3)}`;
  if (register === 'GB-NIC') return /^1[0-9]{5}$/.test(number) ? `GB-NIC-${number}` : null;
  const plain = number.replace(/^0+/, '');
  if (!CHARITY.test(plain)) return null;
  return register === null && /^1[0-9]{5}$/.test(plain) ? null : `GB-CHC-${plain}`;
}

/** A company number as Companies House writes it, with the zeros a spreadsheet drops put back. */
export function companyId(value: string): string | null {
  const number = compact(value);
  const whole = /^[0-9]{5,7}$/.test(number) ? number.padStart(8, '0') : number;
  return COMPANY.test(whole) && !/^0+$/.test(whole) ? `GB-COH-${whole}` : null;
}

/** The numbers a recipient was published with: in its id, or in fields of their own. */
export function recipientNumbers(published: {
  readonly ref: string | null;
  readonly charityNumber: string | null;
  readonly companyNumber: string | null;
}): { charity: string | null; company: string | null } {
  const [, register = '', number = ''] =
    /^\s*(GB-(?:CHC|SC|NIC|COH))\s*-\s*(.+)$/i.exec(published.ref ?? '') ?? [];
  const list = register.toUpperCase();
  // A charity that belongs to another is published as its number, a hyphen and
  // a digit or more. It is not that other charity.
  const linked = list === 'GB-CHC' && /^[0-9]+-[0-9]+\s*$/.test(number);
  const { charityNumber, companyNumber } = published;
  return {
    charity:
      (list === 'GB-CHC' && !linked) || list === 'GB-SC' || list === 'GB-NIC'
        ? charityId(number, list)
        : charityNumber === null || linked || /^\s*[0-9]+-[0-9]+\s*$/.test(charityNumber)
          ? null
          : charityId(charityNumber),
    company:
      list === 'GB-COH'
        ? companyId(number)
        : companyNumber === null
          ? null
          : companyId(companyNumber),
  };
}

/** Endings that say what kind of body it is, which one funder writes and the next leaves out. */
const ENDINGS =
  / (?:ltd|limited|cic|cio|scio|plc|llp|incorporated|registered charity|community interest company|charitable incorporated organisation)$/;

/** A name as two funders would both write it: no case, accents, punctuation, "the" or legal ending. */
export function nameKey(name: string): string | null {
  let key = name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\([^()]*\)/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/(?<=\p{L})['’‘`.](?=\p{L})/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^the /, '');
  while (ENDINGS.test(key)) key = key.replace(ENDINGS, '');
  key = Array.from(key).slice(0, 300).join('').trim();
  return key === '' ? null : key;
}

/** Whether an id is one no two publishers could use for different recipients. */
export const isSharedRef = (ref: string): boolean =>
  /^(?:360G|[A-Z]{2}|X[IM])-[A-Z0-9_]+-\S+$/i.test(ref);

const count = z.number().int().min(0);

export const fundingShareSchema = z.strictObject({
  grants: count,
  amountMinor: count,
});

/** Somebody open data names who has this organisation's name and not its number. */
export const recipientSuggestionSchema = z.strictObject({
  /** One of their grants, which says who is meant when somebody answers. */
  grantId: idSchema,
  name: z.string(),
  /** The id the funder gave them, or null where it gave none. */
  reference: z.string().nullable(),
  /** The charity or company number they were published with, or null. */
  number: z.string().nullable(),
  grants: count,
  amountMinor: count,
  otherCurrency: count,
  /** Up to three of the funders, and how many there are in all. */
  funders: z.array(z.string()),
  funderCount: count,
  firstAwardedOn: dateSchema,
  lastAwardedOn: dateSchema,
  /** Places, by code, that their grants are in. */
  places: z.array(z.string()),
  /** 1970, as nobody has answered yet, so that an answer given since is noticed (ADR 0089). */
  updatedAt: timestampSchema,
});
export type RecipientSuggestion = z.infer<typeof recipientSuggestionSchema>;

/** What a colleague has said about a recipient in open data. */
export const recipientMatchSchema = z.strictObject({
  id: idSchema,
  name: z.string(),
  reference: z.string().nullable(),
  /** Whether they are this organisation. */
  same: z.boolean(),
  /** Who said so, or null for somebody with no name on record. */
  by: z.string().nullable(),
  at: timestampSchema,
});
export type RecipientMatch = z.infer<typeof recipientMatchSchema>;

export const organisationFundingSchema = z.strictObject({
  organisationId: idSchema,
  name: z.string(),
  /** False where whoever runs the server has named no source, or none has loaded. */
  hasData: z.boolean(),
  currency: z.string(),
  /** The numbers on its record that grants are matched by. */
  numbers: z.array(
    z.strictObject({ scheme: z.string(), number: z.string(), verified: z.boolean() }),
  ),
  /** Grants from others. Those in another currency are counted, and in no amount. */
  grants: count,
  amountMinor: count,
  otherCurrency: count,
  funderCount: count,
  firstAwardedOn: dateSchema.nullable(),
  lastAwardedOn: dateSchema.nullable(),
  /** The workspace's own published grants, which are in none of the figures. */
  own: fundingShareSchema,
  /** A funder in the figures that has the workspace's own name, where nobody has said which is it. */
  perhapsUs: z.strictObject({ id: idSchema, name: z.string() }).nullable(),
  /** The ten newest financial years with a grant or between two, oldest first. */
  years: z.array(
    z.strictObject({ year: z.number().int(), name: z.string(), ...fundingShareSchema.shape }),
  ),
  /** The ten who have given the most. */
  funders: z.array(
    z.strictObject({
      id: idSchema,
      name: z.string(),
      ...fundingShareSchema.shape,
      lastAwardedOn: dateSchema,
    }),
  ),
  /** Other names its grants were published under. */
  alsoKnownAs: z.array(z.strictObject({ name: z.string(), grants: count })),
  recent: z.array(openGrantSummarySchema),
  suggestions: z.array(recipientSuggestionSchema),
  /** Suggestions there was no room for. */
  moreSuggestions: count,
  answers: z.array(recipientMatchSchema),
  /** Licences single grants were published under, where they are not the source's own. */
  licences: z.array(z.strictObject({ licence: z.string(), licenceUrl: z.string().nullable() })),
  credits: z.array(creditSchema),
});
export type OrganisationFunding = z.infer<typeof organisationFundingSchema>;

export const organisationGrantsQuerySchema = z.strictObject({ cursor: cursorSchema.optional() });
export type OrganisationGrantsQuery = z.infer<typeof organisationGrantsQuerySchema>;

export const organisationGrantsSchema = z.strictObject({
  grants: z.array(openGrantSummarySchema),
  nextCursor: cursorSchema.nullable(),
});
export type OrganisationGrants = z.infer<typeof organisationGrantsSchema>;

/** Whether the recipient of a published grant is this organisation. */
export const recipientAnswerSchema = z.strictObject({ grantId: idSchema, same: z.boolean() });
export type RecipientAnswer = z.infer<typeof recipientAnswerSchema>;
