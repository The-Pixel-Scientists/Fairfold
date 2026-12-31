// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A row against the record it matches (ADR 0067): which fields the file
// would change, the values before and after in words for the preview, and
// what the file holds that an import never changes: a person's email address,
// which their account may use, and an identifier the organisation already
// has. Only cells with something in them are compared.

import {
  countryName,
  customValueWords,
  type CustomValue,
  type CustomValues,
} from '@pixel-scientists/domain/platform';
import {
  legalForms,
  type ExistingOrganisation,
  type ExistingParty,
  type ExistingPerson,
  type IdentifierInput,
  type NewParty,
  type PartyImportChange,
} from '@pixel-scientists/party/contracts';

import {
  filled,
  isOwnImportField,
  ownImportField,
  type ImportCells,
  type ImportColumnField,
  type ImportField,
  type ImportRowNote,
  type ImportRules,
  type ReadImportRow,
} from '../../contracts/index.ts';

export interface FieldChange {
  readonly field: ImportColumnField;
  readonly before: string;
  readonly after: string;
}

export interface Comparison {
  readonly changes: readonly FieldChange[];
  readonly notes: readonly ImportRowNote[];
  /** The change to make, or null when the record matches the file. */
  readonly change: PartyImportChange | null;
}

type Values = Partial<Record<ImportField, string>>;

/** A record's values as the cells that would make it. */
export function valuesOf(party: ExistingParty): Values {
  if (party.kind === 'person') {
    const { givenName, familyName, email, phone } = party.details;
    return { given_name: givenName, family_name: familyName, email: email ?? '', phone };
  }
  const { name, legalForm, registeredAddress: address, website } = party.details;
  return {
    name,
    legal_form: legalForm,
    address_line1: address.line1,
    address_line2: address.line2 ?? '',
    town: address.town,
    postcode: address.postcode,
    country_code: address.countryCode,
    website,
  };
}

/** What a record holds, to tell later whether anyone has changed it. The job's id keeps digests apart. */
export const comparedText = (importId: string, party: ExistingParty): string =>
  JSON.stringify([
    importId,
    party.details,
    party.kind === 'organisation' ? party.identifiers : [],
    Object.entries(party.own).sort(([a], [b]) => (a < b ? -1 : 1)),
  ]);

/** The column of the record a field fills, as party names it. */
export function columnOf(field: ImportColumnField): string {
  if (isOwnImportField(field)) return field.replace('own.', 'custom.');
  return ['town', 'postcode', 'country_code'].includes(field) ? `address_${field}` : field;
}

/** A value as staff read it. */
function inWords(field: ImportField, value: string): string {
  if (field === 'legal_form')
    return (legalForms as Readonly<Record<string, string>>)[value] ?? value;
  if (field === 'country_code') return countryName(value);
  return value;
}

const identifierWords = ({ scheme, identifier }: IdentifierInput) => `${scheme}-${identifier}`;

/** The values of the row's record that a file can change. */
function afterValues(party: NewParty): Values {
  if (party.kind === 'person') {
    const { givenName, familyName, phone } = party.input;
    return { given_name: givenName, family_name: familyName, phone: phone ?? '' };
  }
  const { name, legalForm, registeredAddress: address, website } = party.input;
  return {
    name,
    legal_form: legalForm,
    address_line1: address.line1,
    address_line2: address.line2 ?? '',
    town: address.town,
    postcode: address.postcode,
    country_code: address.countryCode,
    website: website ?? '',
  };
}

function ownChanges(existing: ExistingParty, own: CustomValues, rules: ImportRules) {
  const sorted = (value: CustomValue | undefined) =>
    JSON.stringify(Array.isArray(value) ? value.toSorted() : (value ?? null));
  return rules.fields.flatMap((field) => {
    const after = own[field.key];
    if (after === undefined || sorted(after) === sorted(existing.own[field.key])) return [];
    return [
      {
        key: field.key,
        value: after,
        field: ownImportField(field.key),
        before: customValueWords(field, existing.own[field.key], rules.currency),
        after: customValueWords(field, after, rules.currency),
      },
    ];
  });
}

function identifierChange(existing: ExistingOrganisation, party: NewParty) {
  const wanted = party.kind === 'organisation' ? party.input.identifiers[0] : undefined;
  if (wanted === undefined) return { add: undefined, kept: false };
  const held = existing.identifiers.find(({ scheme }) => scheme === wanted.scheme);
  return held === undefined
    ? { add: wanted, kept: false }
    : { add: undefined, kept: held.identifier !== wanted.identifier };
}

const emailDiffers = (existing: ExistingPerson, party: NewParty) =>
  party.kind === 'person' && party.input.email !== existing.details.email?.toLowerCase();

/** What the row would change on `existing`. The row was read over that record, so has no error. */
export function compare(
  cells: ImportCells,
  read: ReadImportRow & { readonly party: NewParty },
  existing: ExistingParty,
  rules: ImportRules,
): Comparison {
  const before = valuesOf(existing);
  const after = afterValues(read.party);
  const changes: FieldChange[] = (Object.keys(after) as ImportField[]).flatMap((field) => {
    const [was = '', is = ''] = [before[field], after[field]];
    return filled(cells[field]) === undefined || was === is
      ? []
      : [{ field, before: inWords(field, was), after: inWords(field, is) }];
  });
  const details = changes.length > 0;
  const own = ownChanges(existing, read.own, rules);
  const notes: ImportRowNote[] = [];
  let identifier: IdentifierInput | undefined;
  /** For a record that has none. One that is there is the person's own. */
  let addedEmail: string | undefined;
  if (existing.kind === 'organisation') {
    const { add, kept } = identifierChange(existing, read.party);
    identifier = add;
    if (add !== undefined) {
      changes.push({ field: 'identifier', before: '', after: identifierWords(add) });
    }
    if (kept) notes.push('identifier_kept');
  } else if (filled(cells.email) !== undefined && emailDiffers(existing, read.party)) {
    if (existing.details.email === null && read.party.kind === 'person') {
      addedEmail = read.party.input.email ?? undefined;
      changes.push({ field: 'email', before: '', after: addedEmail ?? '' });
    } else notes.push('email_kept');
  }
  changes.push(
    ...own.map(({ field, before: was, after: is }) => ({ field, before: was, after: is })),
  );
  if (changes.length === 0) return { changes, notes, change: null };

  const ownValues: CustomValues = Object.fromEntries(own.map(({ key, value }) => [key, value]));
  const extra = own.length === 0 ? {} : { own: ownValues };
  if (read.party.kind === 'person') {
    const { givenName, familyName, phone } = read.party.input;
    return {
      changes,
      notes,
      change: {
        kind: 'person',
        id: existing.id,
        ...(details || addedEmail !== undefined
          ? {
              details: {
                givenName,
                familyName,
                phone,
                ...(addedEmail === undefined ? {} : { email: addedEmail }),
              },
            }
          : {}),
        ...extra,
      },
    };
  }
  const { name, legalForm, registeredAddress, website } = read.party.input;
  return {
    changes,
    notes,
    change: {
      kind: 'organisation',
      id: existing.id,
      ...(details ? { details: { name, legalForm, registeredAddress, website } } : {}),
      ...(identifier === undefined ? {} : { identifier }),
      ...extra,
    },
  };
}
