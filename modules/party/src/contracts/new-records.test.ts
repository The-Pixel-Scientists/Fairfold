// SPDX-License-Identifier: AGPL-3.0-or-later

import { permissions } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import { duplicateCandidateSchema } from './merge.ts';
import { newPartySchema, newPartyTerms } from './new-records.ts';

const organisation = {
  kind: 'organisation',
  input: {
    name: 'Northfield Community Garden',
    legalForm: 'charitable_incorporated_organisation',
    identifiers: [{ scheme: 'GB-CHC', identifier: '1234567' }],
    registeredAddress: { line1: '1 High Street', town: 'Northfield', postcode: 'SW1A 1AA' },
  },
};

const person = {
  kind: 'person',
  input: { givenName: 'Ada', familyName: 'Lovelace', email: 'ada@example.org' },
};

const parses = (value: unknown) => newPartySchema.safeParse(value).success;

describe('new party record', () => {
  it('accepts an organisation and a person', () => {
    expect(parses(organisation)).toBe(true);
    expect(parses(person)).toBe(true);
    expect(parses({ ...person, input: { ...person.input, phone: '020 7946 0000' } })).toBe(true);
  });

  it('refuses a field beyond the record, at either level', () => {
    expect(parses({ ...person, verified: true })).toBe(false);
    expect(parses({ ...person, input: { ...person.input, consent: 'given' } })).toBe(false);
    expect(parses({ ...organisation, input: { ...organisation.input, status: 'active' } })).toBe(
      false,
    );
  });

  it('refuses a person without an email address, and a record of the other kind', () => {
    expect(parses({ ...person, input: { givenName: 'Ada', familyName: 'Lovelace' } })).toBe(false);
    expect(parses({ kind: 'person', input: organisation.input })).toBe(false);
  });

  it('both stand under the import permission, with every returned field classified', () => {
    expect(Object.keys(newPartyTerms.duplicates.classification).sort()).toEqual(
      Object.keys(duplicateCandidateSchema.shape).sort(),
    );
    for (const terms of Object.values(newPartyTerms)) {
      expect(terms.permission).toBe('crm.imports.run');
      expect(Object.hasOwn(permissions, terms.permission)).toBe(true);
    }
  });
});
