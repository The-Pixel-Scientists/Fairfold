// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { charityId, companyId, isSharedRef, nameKey, recipientNumbers } from './recipients.ts';

describe('charityId', () => {
  it.each([
    ['1234567', 'GB-CHC-1234567'],
    [' 1234567 ', 'GB-CHC-1234567'],
    ['1 234 567', 'GB-CHC-1234567'],
    ['0234567', 'GB-CHC-234567'],
    ['sc012345', 'GB-SC-SC012345'],
    ['SC 012345', 'GB-SC-SC012345'],
    ['NIC100123', 'GB-NIC-100123'],
  ])('reads %s, with no register given, as %s', (written, id) => {
    expect(charityId(written)).toBe(id);
  });

  it.each([
    ['GB-CHC', '100123', 'GB-CHC-100123'],
    ['GB-SC', '012345', 'GB-SC-SC012345'],
    ['GB-NIC', '100123', 'GB-NIC-100123'],
    ['GB-NIC', 'NIC100123', 'GB-NIC-100123'],
  ] as const)('reads %s %s as %s', (register, written, id) => {
    expect(charityId(written, register)).toBe(id);
  });

  it('does not guess', () => {
    // Six digits that start with a 1 are on two registers.
    for (const written of ['100123', '12345', '2234567', 'exempt', '', '0', 'SC12345']) {
      expect(charityId(written), written).toBeNull();
    }
    expect(charityId('SC012345', 'GB-CHC')).toBeNull();
    expect(charityId('200123', 'GB-NIC')).toBeNull();
  });
});

describe('companyId', () => {
  it.each([
    ['01234567', 'GB-COH-01234567'],
    ['1234567', 'GB-COH-01234567'],
    ['sc 123456', 'GB-COH-SC123456'],
    ['IP12345R', null],
    ['R0000123', 'GB-COH-R0000123'],
    ['00000000', null],
    ['123', null],
    ['none', null],
  ])('reads %s as %s', (written, id) => {
    expect(companyId(written)).toBe(id);
  });
});

describe('recipientNumbers', () => {
  const read = (ref: string | null, charityNumber?: string, companyNumber?: string) =>
    recipientNumbers({
      ref,
      charityNumber: charityNumber ?? null,
      companyNumber: companyNumber ?? null,
    });

  it('reads the id, and fields of their own, so a charity that is a company has both', () => {
    expect(read('GB-CHC-1234567', undefined, '1234567')).toEqual({
      charity: 'GB-CHC-1234567',
      company: 'GB-COH-01234567',
    });
    expect(read('gb-coh-1234567', '1234567')).toEqual({
      charity: 'GB-CHC-1234567',
      company: 'GB-COH-01234567',
    });
    expect(read('360G-Maker-ORG:7', '1234567')).toEqual({
      charity: 'GB-CHC-1234567',
      company: null,
    });
    expect(read(null)).toEqual({ charity: null, company: null });
  });

  it('keeps to the id where the two disagree', () => {
    expect(read('GB-CHC-1234567', '1234568').charity).toBe('GB-CHC-1234567');
  });

  it('never takes a charity that belongs to another for that other one', () => {
    expect(read('GB-CHC-1234567-3').charity).toBeNull();
    expect(read('GB-CHC-1234567-3', '1234567').charity).toBeNull();
    expect(read(null, '1234567-3').charity).toBeNull();
  });

  it('leaves a register it does not know alone', () => {
    expect(read('US-EIN-123456789')).toEqual({ charity: null, company: null });
  });
});

describe('nameKey', () => {
  it('is the same however two funders write one name', () => {
    const names = [
      'The Tideway Youth Project',
      'TIDEWAY YOUTH PROJECT LTD',
      'Tideway Youth Project (Limited)',
      ' Tideway  Youth-Project CIO ',
      'Tidewáy Youth Project Limited',
    ];
    expect(new Set(names.map(nameKey))).toEqual(new Set(['tideway youth project']));
    expect(nameKey('St. Aidan’s & St Bede')).toBe(nameKey("St Aidan's and St Bede"));
  });

  it('keeps different names apart, and has none for a name of marks alone', () => {
    expect(nameKey('Tideway Youth')).not.toBe(nameKey('Tideway Youth Project'));
    expect(nameKey('Limited')).toBe('limited');
    expect(nameKey('Плай')).toBe('плаи');
    expect(nameKey(' (-) ')).toBeNull();
  });
});

describe('isSharedRef', () => {
  it('knows an id that names its list or its publisher from one only its publisher knows', () => {
    for (const ref of ['GB-CHC-1234567', '360G-Maker-ORG:7', 'XI-ROR-04tdp4m09']) {
      expect(isSharedRef(ref), ref).toBe(true);
    }
    for (const ref of ['7', 'ORG 7', 'org-7']) expect(isSharedRef(ref), ref).toBe(false);
  });
});
