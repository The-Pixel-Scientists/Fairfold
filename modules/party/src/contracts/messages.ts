// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The party module's validation messages, in the words of
// docs/CONTENT-STYLE.md: what is wrong and how to fix it, at a reading age
// the portal can use. Each is attached with says(), which marks it as written
// from a catalogue, so messageForIssue() shows it on both sides.

import { inOurWords } from '@pixel-scientists/domain/platform';
import { z } from 'zod';

export const partyMessages = {
  organisationName: 'Enter the name of the organisation.',
  legalForm: 'Choose the type of organisation.',
  givenName: 'Enter your first name.',
  familyName: 'Enter your last name.',
  hiddenCharacters: 'Remove line breaks and hidden characters.',
  addressLine: 'Enter the first line of the address.',
  town: 'Enter the town or city.',
  postcode: 'Enter a UK postcode, like SW1A 1AA.',
  postcodeAbroad: 'Enter the postcode or zip code, or leave it empty if the address has none.',
  countryCode: 'Choose the country from the list.',
  website: 'Enter a website address that starts with https://, like https://example.org.',
  phone: 'Enter a phone number, like 01632 960 001 or +44 7700 900 982.',
  identifierOncePerType: 'Add each type of number only once.',
  emailHeld:
    'This person signs in with their email address. Only they can change it, from their own account.',
  scheme: "Choose a UK register, or enter another register's code from org-id.guide, like US-EIN.",
  otherIdentifier:
    'Enter the number as the register writes it: up to 40 letters, numbers, brackets, dots, slashes, underscores or hyphens.',
  charityNumber: 'Enter a charity number of 6 or 7 digits, like 1234567.',
  scottishCharityNumber: 'Enter a Scottish charity number: SC and 6 digits, like SC012345.',
  northernIrishCharityNumber: 'Enter a Northern Ireland charity number, like NIC100123 or 100123.',
  companyNumber: 'Enter a company number of 8 numbers, or 2 letters and 6 numbers, like SC123456.',
  societyNumber: "Enter the society's register number, like 12345R or RS001234.",
  rorId: 'Enter the ROR id as ror.org shows it, like 03h2bxq36 or https://ror.org/03h2bxq36.',
  relationshipKinds:
    'Choose a relationship that fits these two records, like a person as the contact for an organisation.',
  relationshipDates: 'Enter an end date that is the same as or after the start date.',
  identifierAlreadyVerified:
    'This number is already verified on another organisation. Check the possible duplicates and merge them.',
  identifierVerifiedStays:
    'This number was checked against its register, so it stays. Change the number if it is wrong.',
  suppressionReason:
    'Choose a reason: unsubscribed, bounced, complained, Fundraising Preference Service request or staff entry.',
  stopReason: 'Choose how they asked: they told you, or a Fundraising Preference Service request.',
  stopChannels: 'Choose at least one way of contacting them to stop.',
  stopFps: 'A Fundraising Preference Service request stops all marketing. Choose all marketing.',
  purposeNotOffered:
    'Choose one of the things this funder offers to contact you about. Refresh the page to see them.',
  skipCode:
    'Choose a reason the message was not sent: no consent, consent withdrawn, suppressed, erased or no address.',
} as const;

export type PartyMessage = (typeof partyMessages)[keyof typeof partyMessages];

/** A refinement's options, for a message from the list above. */
export function says(message: PartyMessage) {
  return inOurWords(message);
}

/** A value from a checked list, refused with `message`; the OpenAPI document still lists the values. */
export function choice<const T extends readonly [string, ...string[]]>(
  values: T,
  message: PartyMessage,
) {
  const allowed: readonly string[] = values;
  // nosemgrep: tps-contracts-meta-claims-no-checks -- the enum lists exactly the values the z.enum(values) pipe below checks, for the OpenAPI document; refine() gives the catalogue message first (ADR 0004)
  return z
    .string()
    .refine((value) => allowed.includes(value), { ...says(message), abort: true })
    .meta({ enum: [...values] })
    .pipe(z.enum(values));
}
