// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { knownBy } from './recipients.ts';

const record = (...ids: [string, string][]) =>
  ids.map(([scheme, identifier]) => ({ scheme, identifier, verified: false }));

describe('knownBy', () => {
  it('compares a charity and a company number each with its own', () => {
    expect(knownBy(record(['GB-CHC', '1234567'], ['GB-COH', '01234567']))).toEqual({
      refs: ['GB-CHC-1234567', 'GB-COH-01234567', 'GB-COH-1234567'],
      charities: ['GB-CHC-1234567'],
      companies: ['GB-COH-01234567'],
    });
  });

  it('lists every way the same number is published', () => {
    expect(knownBy(record(['GB-NIC', '100123'])).refs).toEqual([
      'GB-NIC-100123',
      'GB-NIC-NIC100123',
    ]);
    expect(knownBy(record(['XI-ROR', '04TDP4M09'])).refs).toContain('XI-ROR-04tdp4m09');
  });

  it('knows nobody by nothing', () => {
    expect(knownBy([])).toEqual({ refs: [], charities: [], companies: [] });
  });
});
