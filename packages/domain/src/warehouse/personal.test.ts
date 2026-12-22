// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  personalColumns,
  personalDataInputSchema,
  personalTableLabel,
  personalTableNames,
  warehouseTables,
  type ClassificationLookup,
} from './index.ts';

const people = (email: string): ClassificationLookup => ({
  'party.person': {
    id: { sensitivity: 'internal' },
    given_name: { sensitivity: 'personal' },
    family_name: { sensitivity: 'personal' },
    email: { sensitivity: email },
    phone: { sensitivity: 'personal' },
  },
});

describe('personal tables', () => {
  it('are no part of the model a contract, a report or a kept version is made from', () => {
    for (const table of personalTableNames) {
      expect(Object.keys(warehouseTables)).not.toContain(table);
    }
    expect(personalTableNames.map(personalTableLabel)).toEqual([
      'dim_person_details',
      'dim_organisation_address',
    ]);
  });

  it('let personal columns out, and refuse special category and unclassified ones', () => {
    expect(personalColumns('person_details', people('personal')).map(({ name }) => name)).toEqual([
      'person_id',
      'given_name',
      'family_name',
      'email',
      'phone',
    ]);
    expect(() => personalColumns('person_details', people('special_category'))).toThrow(
      'may never leave',
    );
    expect(() => personalColumns('person_details', {})).toThrow('may never leave');
  });

  it('are turned on only by somebody who says they understand', () => {
    const says = (value: unknown) => personalDataInputSchema.safeParse(value).success;
    expect(says({ allowed: true, understood: true })).toBe(true);
    expect(says({ allowed: true })).toBe(false);
    expect(says({ allowed: true, understood: false })).toBe(false);
    expect(says({ allowed: false })).toBe(true);
  });
});
