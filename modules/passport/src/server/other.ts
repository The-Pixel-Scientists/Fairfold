// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Whether the profile that came back is from the organisation the funder
// asked. Anyone holding a code can answer with their own workspace's
// profile, so a code passed to the wrong person brings the wrong
// organisation's details. This only says so: a person decides.

import type { OtherOrganisation, SharedContent } from '../contracts/index.ts';

/** An organisation as the shared record holds it: its name, and each register's number. */
export interface OrganisationOnRecord {
  readonly name: string;
  readonly numbers: readonly { readonly scheme: string; readonly identifier: string }[];
}

/** A number without its spaces, or its zeros in front. */
const plainNumber = (value: string): string =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^0+/, '');

/** A charity's number without the letters Scotland's and Northern Ireland's registers add, which people leave off. */
const charityDigits = (value: string): string =>
  plainNumber(plainNumber(value).replace(/^(?:NIC|SC)(?=\d)/, ''));

/** The charity register a number says it is on, or null where it is digits alone. */
function registerOf(value: string): string | null {
  const [, letters] = /^(NIC|SC)\d/.exec(plainNumber(value)) ?? [];
  if (letters === undefined) return null;
  return letters === 'SC' ? 'GB-SC' : 'GB-NIC';
}

/** A name without what people leave out or write two ways: "The", "Ltd", "&", capitals and punctuation. */
const plainName = (value: string): string =>
  value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:the|ltd|limited|cio|cic|plc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const COMPANIES_HOUSE = 'GB-COH';
const ENGLAND_AND_WALES = 'GB-CHC';
const CHARITY_REGISTERS = new Set([ENGLAND_AND_WALES, 'GB-SC', 'GB-NIC']);

/** Whether a number sent is one on record, is not, or cannot be compared with any. */
type Compared = 'same' | 'different' | 'unknown';

/**
 * A charity can be on two registers, with a number on each, and a profile
 * holds one. So a number is different only from another on its own register.
 */
function compareCharity({ numbers }: OrganisationOnRecord, sent: string): Compared {
  if (plainNumber(sent) === '') return 'unknown';
  const register = registerOf(sent);
  const same = numbers.some(
    ({ scheme, identifier }) =>
      (register === null ? CHARITY_REGISTERS.has(scheme) : scheme === register) &&
      charityDigits(identifier) === charityDigits(sent),
  );
  if (same) return 'same';
  return numbers.some(({ scheme }) => scheme === (register ?? ENGLAND_AND_WALES))
    ? 'different'
    : 'unknown';
}

function compareCompany({ numbers }: OrganisationOnRecord, sent: string): Compared {
  const ours = numbers.filter(({ scheme }) => scheme === COMPANIES_HOUSE);
  if (ours.length === 0 || plainNumber(sent) === '') return 'unknown';
  return ours.some(({ identifier }) => plainNumber(identifier) === plainNumber(sent))
    ? 'same'
    : 'different';
}

/**
 * What was asked for and what came, side by side, when they do not look like
 * the same organisation; null when they do. A registered number that matches
 * settles it, whatever the names say. A different number on the same
 * register is a different organisation. Otherwise the names have to agree.
 */
export function otherOrganisation(
  asked: OrganisationOnRecord | null,
  sent: SharedContent,
): OtherOrganisation | null {
  if (asked === null) return null;
  const compared = [
    compareCharity(asked, sent.details?.charityNumber ?? ''),
    compareCompany(asked, sent.details?.companyNumber ?? ''),
  ];
  if (compared.includes('same')) return null;
  const names = [sent.name, sent.details?.otherName ?? ''].map(plainName);
  if (!compared.includes('different') && names.includes(plainName(asked.name))) return null;
  return {
    asked: { name: asked.name, numbers: asked.numbers.map(({ identifier }) => identifier) },
    sent: {
      name: sent.name,
      numbers: [sent.details?.charityNumber ?? '', sent.details?.companyNumber ?? ''].filter(
        (value) => value !== '',
      ),
    },
  };
}
