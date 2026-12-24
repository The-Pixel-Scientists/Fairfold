// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { SharedContent } from '../contracts/index.ts';
import { otherOrganisation } from './other.ts';

const profile = (
  name: string,
  numbers: { charity?: string; company?: string; otherName?: string } | null = null,
): SharedContent => ({
  name,
  details:
    numbers === null
      ? null
      : {
          otherName: numbers.otherName ?? null,
          legalForm: null,
          charityNumber: numbers.charity ?? null,
          companyNumber: numbers.company ?? null,
          foundedOn: null,
          purpose: null,
          activities: null,
          beneficiaries: null,
          worksIn: null,
        },
  contact: null,
  figures: null,
  bank: null,
  extraDetails: null,
});

const onRecord = (name: string, ...numbers: [scheme: string, identifier: string][]) => ({
  name,
  numbers: numbers.map(([scheme, identifier]) => ({ scheme, identifier })),
});

describe('whether the profile is from the organisation that was asked', () => {
  it.each([
    ['the same name', onRecord('Quillfeather Trust'), profile('Quillfeather Trust')],
    [
      'a name written another way',
      onRecord('The Quillfeather & Hollin Trust Ltd.'),
      profile('Quillfeather and Hollin Trust'),
    ],
    [
      'the name it is also known by',
      onRecord('Quillfeather'),
      profile('Q Community Trust', { otherName: 'Quillfeather' }),
    ],
    [
      'the same number under a new name',
      onRecord('Quillfeather Trust', ['GB-CHC', '1123456']),
      profile('Hollin Trust', { charity: '1123 456' }),
    ],
    [
      'the same number with its register’s letters',
      onRecord('Quillfeather Trust', ['GB-NIC', '100123']),
      profile('Quillfeather Trust', { charity: 'NIC100123' }),
    ],
    [
      'a company number without its first nought',
      onRecord('Quillfeather Trust', ['GB-COH', '01234567']),
      profile('Quillfeather', { company: '1234567' }),
    ],
    [
      'one number that matches beside one that does not',
      onRecord('Quillfeather Trust', ['GB-CHC', '1123456'], ['GB-COH', '01234567']),
      profile('Quillfeather Trust', { charity: '1123456', company: '07654321' }),
    ],
    [
      'the same name and numbers that cannot be compared',
      onRecord('Quillfeather Trust', ['GB-COH', '01234567']),
      profile('Quillfeather Trust', { charity: '1123456' }),
    ],
    [
      'a charity on two registers that gave the number from the other one',
      onRecord('Quillfeather Trust', ['GB-SC', 'SC012345']),
      profile('Quillfeather Trust', { charity: '1123456' }),
    ],
    [
      'a Scottish number on a charity we hold by its English one',
      onRecord('Quillfeather Trust', ['GB-CHC', '1123456']),
      profile('Quillfeather Trust', { charity: 'SC012345' }),
    ],
    [
      'a Scottish number without its letters',
      onRecord('Quillfeather Trust', ['GB-SC', 'SC012345']),
      profile('Hollin Trust', { charity: '012345' }),
    ],
    ['an organisation no longer on record', null, profile('Anybody')],
  ])('says nothing about %s', (_, asked, sent) => {
    expect(otherOrganisation(asked, sent)).toBeNull();
  });

  it('shows both sides when the names differ', () => {
    expect(
      otherOrganisation(
        onRecord('Stichting Hollinsea', ['NL-KVK', '12345678']),
        profile('Quillfeather Trust', { charity: '1123456' }),
      ),
    ).toEqual({
      asked: { name: 'Stichting Hollinsea', numbers: ['12345678'] },
      sent: { name: 'Quillfeather Trust', numbers: ['1123456'] },
    });
  });

  it.each([
    ['another Scottish number', ['GB-SC', 'SC012345'], { charity: 'SC054321' }],
    ['the same digits on another register', ['GB-SC', 'SC123456'], { charity: 'NIC123456' }],
    [
      'a Scottish company’s digits without its letters',
      ['GB-COH', 'SC123456'],
      { company: '123456' },
    ],
  ] as const)('shows both sides for %s', (_, [scheme, identifier], numbers) => {
    expect(
      otherOrganisation(
        onRecord('Quillfeather Trust', [scheme, identifier]),
        profile('Hollin Trust', numbers),
      ),
    ).not.toBeNull();
  });

  it('shows both sides when the names agree and the numbers do not', () => {
    expect(
      otherOrganisation(
        onRecord('Quillfeather Trust', ['GB-CHC', '1123456']),
        profile('Quillfeather Trust', { charity: '1199999' }),
      ),
    ).toEqual({
      asked: { name: 'Quillfeather Trust', numbers: ['1123456'] },
      sent: { name: 'Quillfeather Trust', numbers: ['1199999'] },
    });
  });
});
