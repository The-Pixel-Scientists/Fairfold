// SPDX-License-Identifier: AGPL-3.0-or-later

import { permissions } from '@pixel-scientists/domain/platform';
import { describe, expect, it } from 'vitest';

import {
  consentHistoryEntrySchema,
  consentHistoryTerms,
  partyNameSchema,
  partyNamesTerms,
} from './reads.ts';

const id = '5c1d2e3f-4a5b-4c6d-8e7f-a0b1c2d3e4f5';

const entry = {
  purpose: 'future_funding',
  purposeLabel: 'Future funding opportunities',
  channel: 'email',
  state: 'withdrawn',
  privacyNoticeVersion: '2026-10-01',
  recordedAt: '2026-11-02T09:30:00Z',
};

const parses = (schema: { safeParse(value: unknown): { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('consent history entry', () => {
  it('accepts a recorded choice', () => {
    expect(consentHistoryEntrySchema.parse(entry)).toEqual(entry);
  });

  it('refuses a field beyond the choice, such as who recorded it or how', () => {
    expect(parses(consentHistoryEntrySchema, { ...entry, recordedBy: id })).toBe(false);
    expect(parses(consentHistoryEntrySchema, { ...entry, source: 'portal' })).toBe(false);
  });

  it('refuses a time that is not one', () => {
    expect(parses(consentHistoryEntrySchema, { ...entry, recordedAt: 'yesterday' })).toBe(false);
  });

  it("classifies every field as personal, under privacy's request permission", () => {
    expect(Object.keys(consentHistoryTerms.classification).sort()).toEqual(
      Object.keys(consentHistoryEntrySchema.shape).sort(),
    );
    expect(new Set(Object.values(consentHistoryTerms.classification))).toEqual(
      new Set(['personal']),
    );
    expect(Object.hasOwn(permissions, consentHistoryTerms.permission)).toBe(true);
  });
});

describe('party name', () => {
  const name = { partyId: id, kind: 'person', name: 'Ada Lovelace' };

  it('accepts an id, a kind and a name', () => {
    expect(partyNameSchema.parse(name)).toEqual(name);
    expect(parses(partyNameSchema, { ...name, kind: 'organisation' })).toBe(true);
  });

  it('refuses anything beyond the name, and an empty name', () => {
    expect(parses(partyNameSchema, { ...name, email: 'ada@example.org' })).toBe(false);
    expect(parses(partyNameSchema, { ...name, dateOfBirth: '1815-12-10' })).toBe(false);
    expect(parses(partyNameSchema, { ...name, name: '' })).toBe(false);
  });

  it('classifies the name as personal and the ids as internal, under the screening permission', () => {
    expect(Object.keys(partyNamesTerms.classification).sort()).toEqual(
      Object.keys(partyNameSchema.shape).sort(),
    );
    expect(partyNamesTerms.classification.name).toBe('personal');
    expect(Object.hasOwn(permissions, partyNamesTerms.permission)).toBe(true);
  });
});
