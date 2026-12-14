// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation identifiers, by org-id.guide scheme (ADR 0017). Each is
// stored as the register writes it, so `GB-CHC-1234567` is scheme `GB-CHC`
// and identifier `1234567`. An identifier an applicant types is a claim:
// it never links them to an organisation, and staff verify it later.
//
// The UK registers below have their own names and checks. An organisation
// registered anywhere else gives its register's org-id.guide list code, such
// as US-EIN or NL-KVK, and its number, which is checked for shape only.

import { catalogueParams } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

import { partyMessages, says, type PartyMessage } from './messages.ts';

interface SchemeRule {
  /** Plain words for the list an applicant chooses from. */
  readonly label: string;
  /** Applied after upper-casing and removing spaces. */
  readonly normalise?: (value: string) => string;
  readonly pattern: RegExp;
  /** A check digit test, run once the pattern matches. */
  readonly check?: (value: string) => boolean;
  readonly message: PartyMessage;
}

/** Crockford's base 32, as ROR ids are written. */
const CROCKFORD = '0123456789abcdefghjkmnpqrstvwxyz';

/**
 * Whether a ROR id's last two digits are its checksum: ISO/IEC 7064 MOD
 * 97-10 over the six base 32 characters after the leading 0.
 */
export function isRorChecksum(value: string): boolean {
  let number = 0;
  for (const character of value.toLowerCase().slice(1, 7)) {
    number = number * 32 + CROCKFORD.indexOf(character);
  }
  return String(98 - ((number * 100) % 97)).padStart(2, '0') === value.slice(7);
}

export const identifierSchemes = {
  // Charity Commission for England and Wales: 6 digits, or 7 starting with 1.
  'GB-CHC': {
    label: 'Registered charity in England and Wales',
    pattern: /^(?:[1-9][0-9]{5}|1[0-9]{6})$/,
    message: partyMessages.charityNumber,
  },
  // Office of the Scottish Charity Regulator.
  'GB-SC': {
    label: 'Registered charity in Scotland',
    pattern: /^SC[0-9]{6}$/,
    message: partyMessages.scottishCharityNumber,
  },
  // Charity Commission for Northern Ireland, shown on its register as NIC100123.
  'GB-NIC': {
    label: 'Registered charity in Northern Ireland',
    normalise: (value) => value.replace(/^NIC/, ''),
    pattern: /^1[0-9]{5}$/,
    message: partyMessages.northernIrishCharityNumber,
  },
  // Companies House: 8 digits (a dropped leading zero is put back), 2 letters
  // and 6 digits (SC, NI, OC and others), or R and 7 digits for old
  // Northern Ireland companies.
  'GB-COH': {
    label: 'Company registered with Companies House',
    normalise: (value) => (/^[0-9]{7}$/.test(value) ? `0${value}` : value),
    pattern: /^(?:[0-9]{8}|[A-Z]{2}[0-9]{6}|R[0-9]{7})$/,
    message: partyMessages.companyNumber,
  },
  // FCA Mutuals Public Register. Its numbers have changed form over the
  // years (12345R, IP12345R, RS001234, 2468R(S)), so this checks the shape
  // only; staff verification is the real check.
  'GB-MPR': {
    label: 'Society on the Mutuals Public Register',
    pattern: /^[A-Z]{0,2}[0-9]{1,6}(?:[A-Z]{1,2}|R\(S\))?$/,
    message: partyMessages.societyNumber,
  },
  // Research Organization Registry (#216): a 0, six characters of Crockford's
  // base 32 and two check digits, as in https://ror.org/03h2bxq36.
  // Universities and research bodies anywhere have one. It is stored in
  // capitals like every other number, and shown and linked in lower case,
  // as ror.org writes it (rorDisplay).
  'XI-ROR': {
    label: 'Research organisation with a ROR id',
    normalise: (value) => value.replace(/^HTTPS?:\/\/(?:WWW\.)?ROR\.ORG\//, ''),
    pattern: /^0[0-9A-HJKMNP-TV-Z]{6}[0-9]{2}$/,
    check: isRorChecksum,
    message: partyMessages.rorId,
  },
} as const satisfies Record<string, SchemeRule>;

/** A UK register with its own name and checks. */
export type KnownScheme = keyof typeof identifierSchemes;

/** An org-id.guide list code: a country code or XI or XM, a hyphen, then the register's code. */
export const ORG_ID_LIST = /^(?:[A-Z]{2}|X[IM])-[A-Z0-9_]{2,20}$/;

/** Any other register's number: letters, digits and ( ) . / _ -, as the register writes it. */
export const OTHER_IDENTIFIER = /^[A-Z0-9][A-Z0-9()./_-]{0,39}$/;

/** A register with its own name and checks, or any other org-id.guide list. */
export type IdentifierScheme = KnownScheme | `${string}-${string}`;

/** The registers with their own names and checks, in order of preference. */
export const identifierSchemeIds = Object.keys(identifierSchemes) as [
  KnownScheme,
  ...KnownScheme[],
];

export const isKnownScheme = (scheme: string): scheme is KnownScheme =>
  Object.hasOwn(identifierSchemes, scheme);

/** A scheme as stored and answered: typed as a scheme, checked as an org-id.guide list code. */
export const identifierSchemeSchema = z
  .string()
  .refine((value) => ORG_ID_LIST.test(value), says(partyMessages.scheme)) as unknown as z.ZodType<
  IdentifierScheme,
  string
>;

/** A ROR id as ror.org writes it, in lower case, and its address there. */
export function rorDisplay(identifier: string): { id: string; url: string } {
  const id = identifier.toLowerCase();
  return { id, url: `https://ror.org/${id}` };
}

/** Plain words for a scheme: a UK register's name, or the list code of another. */
export function schemeLabel(scheme: string): string {
  return isKnownScheme(scheme)
    ? identifierSchemes[scheme].label
    : `Register outside the UK (${scheme})`;
}

/** The identifier as the scheme's register writes it, or the value as typed when it is no match. */
export function normaliseIdentifier(scheme: string, value: string): string {
  const compact = value.toUpperCase().replace(/\s+/g, '');
  if (!isKnownScheme(scheme)) return compact;
  const rule: SchemeRule = identifierSchemes[scheme];
  return rule.normalise?.(compact) ?? compact;
}

/** The shape a scheme's numbers must have, and what to say when one does not. */
function ruleFor(scheme: string): {
  pattern: RegExp;
  check?: (value: string) => boolean;
  message: PartyMessage;
} {
  return isKnownScheme(scheme)
    ? identifierSchemes[scheme]
    : { pattern: OTHER_IDENTIFIER, message: partyMessages.otherIdentifier };
}

/** One identifier as an applicant enters it, normalised and checked against its scheme. */
export const identifierInputSchema = z
  .strictObject({
    scheme: z
      .string()
      .trim()
      .toUpperCase()
      .refine(
        (value) => ORG_ID_LIST.test(value),
        says(partyMessages.scheme),
      ) as unknown as z.ZodType<IdentifierScheme, string>,
    identifier: z.string().max(40),
  })
  .overwrite((input) => ({
    ...input,
    identifier: normaliseIdentifier(input.scheme, input.identifier),
  }))
  .superRefine((input, ctx) => {
    const { pattern, check, message } = ruleFor(input.scheme);
    if (!pattern.test(input.identifier) || check?.(input.identifier) === false) {
      ctx.addIssue({ code: 'custom', path: ['identifier'], message, params: catalogueParams });
    }
  });

export type IdentifierInput = z.infer<typeof identifierInputSchema>;
