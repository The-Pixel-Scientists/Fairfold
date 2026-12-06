// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The columns of a CSV file, read in the browser so a member can say which
// column holds which field before the file is uploaded. Only the first
// record is read, as RFC 4180 writes it: commas, quoted cells, doubled
// quotes and line breaks inside quotes. The server reads the whole file
// again and checks every row; nothing here is trusted.

import { IMPORT_MAX_COLUMNS, importFields } from '../../contracts/index.ts';
import type { ImportField } from '../../contracts/index.ts';
import { importFieldWords } from './words.ts';

/** The cells of the file's first record, without a byte order mark. At most IMPORT_MAX_COLUMNS. */
export function firstRecord(text: string): string[] {
  const source = text.startsWith('﻿') ? text.slice(1) : text;
  const cells: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source.charAt(index);
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === ',') {
      cells.push(cell);
      cell = '';
    } else if (char === '\r' || char === '\n') {
      break;
    } else {
      cell += char;
    }
  }
  cells.push(cell);
  const trimmed = cells.map((value) => value.trim());
  return trimmed.length === 1 && trimmed[0] === '' ? [] : trimmed.slice(0, IMPORT_MAX_COLUMNS);
}

const squash = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Other headings people use for a field, squashed to letters and digits. */
const aliases: Readonly<Partial<Record<ImportField, readonly string[]>>> = {
  name: ['organisation', 'organisationname', 'organization', 'organizationname', 'orgname'],
  legal_form: ['legalform', 'type', 'organisationtype'],
  address_line1: ['address', 'address1', 'addressline1', 'street'],
  address_line2: ['address2', 'addressline2'],
  town: ['town', 'city', 'towncity'],
  country_code: ['country', 'countrycode'],
  identifier_scheme: ['register', 'scheme', 'identifierscheme'],
  identifier: ['identifier', 'number', 'charitynumber', 'companynumber', 'registrationnumber'],
  given_name: ['firstname', 'givenname', 'forename'],
  family_name: ['lastname', 'familyname', 'surname'],
  email: ['email', 'emailaddress'],
  phone: ['phone', 'phonenumber', 'telephone', 'mobile'],
};

/**
 * A first guess at which column holds each field, from the headings: a
 * heading that names the field, or a usual alternative. Each column is
 * guessed for one field at most. The member checks and changes it.
 */
export function guessMapping(
  target: keyof typeof importFields,
  headings: readonly string[],
): Partial<Record<ImportField, number>> {
  const squashed = headings.map(squash);
  const taken = new Set<number>();
  const mapping: Partial<Record<ImportField, number>> = {};
  for (const field of importFields[target]) {
    const names = new Set([
      squash(field),
      squash(importFieldWords[field]),
      ...(aliases[field] ?? []),
    ]);
    const index = squashed.findIndex((heading, at) => !taken.has(at) && names.has(heading));
    if (index === -1) continue;
    taken.add(index);
    mapping[field] = index + 1;
  }
  return mapping;
}
