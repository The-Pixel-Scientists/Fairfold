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

/** A number without its spaces, its zeros in front, or the letters Northern Ireland's register adds. */
const plainNumber = (value: string): string =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .replace(/^NIC(?=\d)/, '')
    .replace(/^0+/, '');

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
const CHARITY_REGISTERS = new Set(['GB-CHC', 'GB-SC', 'GB-NIC']);

/**
 * What was asked for and what came, side by side, when they do not look like
 * the same organisation; null when they do. A registered number that matches
 * settles it, whatever the names say. A different number on the same kind of
 * register is a different organisation. Otherwise the names have to agree.
 */
export function otherOrganisation(
  asked: OrganisationOnRecord | null,
  sent: SharedContent,
): OtherOrganisation | null {
  if (asked === null) return null;
  const pairs = [
    {
      ours: asked.numbers.filter(({ scheme }) => CHARITY_REGISTERS.has(scheme)),
      theirs: sent.details?.charityNumber ?? '',
    },
    {
      ours: asked.numbers.filter(({ scheme }) => scheme === COMPANIES_HOUSE),
      theirs: sent.details?.companyNumber ?? '',
    },
  ].filter(({ ours, theirs }) => ours.length > 0 && plainNumber(theirs) !== '');
  const agrees = pairs.some(({ ours, theirs }) =>
    ours.some(({ identifier }) => plainNumber(identifier) === plainNumber(theirs)),
  );
  if (agrees) return null;
  const names = [sent.name, sent.details?.otherName ?? ''].map(plainName);
  if (pairs.length === 0 && names.includes(plainName(asked.name))) return null;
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
