// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { accountOf } from './bank-details.ts';

const plain = { sortCode: '123456', accountNumber: '00123456', rollNumber: '' };
const accountName = 'Riverside Community Trust';

describe('the account that details name', () => {
  it('is one account however UK details are written', () => {
    const written = [
      { kind: 'uk', accountName, sortCode: '12-34-56', accountNumber: '0012 3456' },
      {
        kind: 'uk',
        accountName,
        sortCode: '123456',
        accountNumber: '00123456',
        rollNumber: 'A/1',
      },
      { kind: 'iban', accountName, iban: 'gb00 NWBK 1234 5600 1234 56' },
      {
        kind: 'international',
        accountName,
        country: 'GB',
        bic: 'NWBKGB2L',
        accountNumber: '00123456',
        bankCode: '123456',
      },
    ] as const;
    for (const body of written) expect(accountOf(body).account).toEqual(plain);
  });

  it('is the whole IBAN for an account abroad', () => {
    expect(
      accountOf({ kind: 'iban', accountName, iban: 'DE89 3704 0044 0532 0130 00' }).account,
    ).toEqual({ sortCode: 'IBAN', accountNumber: 'DE89370400440532013000', rollNumber: '' });
  });
});
