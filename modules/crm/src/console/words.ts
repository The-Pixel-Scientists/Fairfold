// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Kinds, statuses, fields and dates in the words the screens use.

import {
  LANGUAGE,
  formatDay as writeDay,
  momentWords,
  modules,
  wordingKeySchema,
  type WordingKey,
} from '@pixel-scientists/domain/platform';
import { legalForms, partyMessages, schemeLabel } from '@pixel-scientists/party/contracts';
import type { IdentifierScheme, ValueHistoryField } from '@pixel-scientists/party/contracts';

import type {
  InteractionKind,
  PartyStatus,
  SourceReference,
  VerificationState,
} from '../contracts/index.ts';

export const statusWords = {
  active: 'Active',
  archived: 'Archived',
  merged: 'Merged',
  erased: 'Erased',
} as const satisfies Record<PartyStatus, string>;

export const verificationWords = {
  verified: 'Verified',
  claimed: 'Unverified',
  none: 'No identifier',
} as const satisfies Record<VerificationState, string>;

export const kindWords = { organisation: 'Organisation', person: 'Person' } as const;

export const interactionWords = {
  note: 'Note',
  call: 'Call',
  meeting: 'Meeting',
  email: 'Email',
  application_submitted: 'Application submitted',
  decision_released: 'Decision released',
} as const satisfies Record<InteractionKind, string>;

export const fieldWords = {
  'organisation.name': 'Name',
  'organisation.legal_form': 'Legal form',
  'organisation.address_line1': 'Address line 1',
  'organisation.address_line2': 'Address line 2',
  'organisation.address_town': 'Town or city',
  'organisation.address_postcode': 'Postcode',
  'organisation.address_country_code': 'Country',
  'organisation.website': 'Website',
  'organisation.identifier': 'Identifier',
  'person.given_name': 'First name',
  'person.family_name': 'Last name',
  'person.email': 'Email address',
  'person.phone': 'Phone number',
} as const satisfies Record<ValueHistoryField, string>;

const regionNames = new Intl.DisplayNames(LANGUAGE, { type: 'region' });

/**
 * A detail's value as a person reads it: a legal form's words and a
 * country's name rather than the codes the record keeps. Anything else, or a
 * code with no words, is shown as it is.
 */
export function fieldValueWords(fieldId: ValueHistoryField, value: string): string {
  if (fieldId === 'organisation.legal_form') {
    return (legalForms as Readonly<Record<string, string>>)[value] ?? value;
  }
  if (fieldId === 'organisation.address_country_code' && /^[A-Z]{2}$/.test(value)) {
    return regionNames.of(value) ?? value;
  }
  return value;
}

export const schemeWords = (scheme: IdentifierScheme): string => schemeLabel(scheme);

/** The tool's name, such as "Grants". */
export const moduleWords = (module: SourceReference['module']): string => modules[module].label;

/** "4 March 2024" for `2024-03-04`. */
export const formatDay = (date: string): string => writeDay(date);

/** "4 March 2024 at 9am" in the browser's time zone, which is the member's own. */
export function formatMoment(iso: string): string {
  const { day, time } = momentWords(new Date(iso));
  return `${day} at ${time}`;
}

/**
 * The portal asks a person for "your first name". Here a member of staff is
 * writing somebody else's, so the same problem is said about that person.
 */
const aboutThePerson: Record<string, string> = {
  [partyMessages.givenName]: "Enter the person's first name.",
  [partyMessages.familyName]: "Enter the person's last name.",
};

/** A problem with a person's details, in words for the member of staff who is entering them. */
export function forStaff(message: string): string;
export function forStaff(message: string | undefined): string | undefined;
export function forStaff(message: string | undefined): string | undefined {
  return message === undefined ? undefined : (aboutThePerson[message] ?? message);
}

/** A person's name, or their email address until they have one. */
export function personName(person: {
  givenName: string | null;
  familyName: string | null;
  email: string | null;
}): string {
  const name = [person.givenName, person.familyName].filter(Boolean).join(' ');
  return name === '' ? (person.email ?? 'No name') : name;
}

/** The key of the organisation's own word for a decision's outcome; null for one this screen has no word for. */
export function outcomeKey(outcome: string): WordingKey | null {
  const key = wordingKeySchema.safeParse(`outcome.${outcome}`);
  return key.success ? key.data : null;
}
