// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { isBankCode, isBic, isIban, isInternationalAccount } from './accounts.ts';
import { bankDetailsInputSchema } from './schemas.ts';

describe('isIban', () => {
  it.each([
    'DE89 3704 0044 0532 0130 00',
    'GB29NWBK60161331926819',
    'fr14 2004 1010 0505 0001 3m02 606',
    'NL91ABNA0417164300',
  ])('accepts %s', (iban) => {
    expect(isIban(iban)).toBe(true);
  });

  it.each([
    ['a wrong check digit', 'DE88 3704 0044 0532 0130 00'],
    ['a wrong length for the country', 'DE89 3704 0044 0532 0130 0'],
    ['a sort code', '12-34-56'],
    ['letters where the check digits go', 'DEAB37040044053201300'],
    ['nothing', ''],
  ])('refuses %s', (_, iban) => {
    expect(isIban(iban)).toBe(false);
  });
});

describe('isBic', () => {
  it.each(['DEUTDEFF', 'DEUTDEFF500', 'chasus33', 'NWBK GB 2L'])('accepts %s', (bic) => {
    expect(isBic(bic)).toBe(true);
  });

  it.each(['DEUTDEF', 'DEUTDEFF50', '1234GB2L', ''])('refuses %s', (bic) => {
    expect(isBic(bic)).toBe(false);
  });
});

describe('account numbers and bank codes abroad', () => {
  it('takes 4 to 34 letters and digits, ignoring spaces and dashes', () => {
    expect(isInternationalAccount('0001-2345 6789')).toBe(true);
    expect(isInternationalAccount('123')).toBe(false);
    expect(isInternationalAccount('A'.repeat(35))).toBe(false);
  });

  it('takes a routing number, an IFSC or nothing', () => {
    expect(isBankCode('021000021')).toBe(true);
    expect(isBankCode('SBIN0001234')).toBe(true);
    expect(isBankCode('')).toBe(true);
    expect(isBankCode('THIS-IS-FAR-TOO-LONG-1')).toBe(false);
  });
});

describe('bankDetailsInputSchema', () => {
  it('reads each kind of account', () => {
    expect(
      bankDetailsInputSchema.parse({
        kind: 'uk',
        accountName: 'Example Trust',
        sortCode: '12-34-56',
        accountNumber: '12345678',
      }),
    ).toMatchObject({ kind: 'uk', rollNumber: '' });
    expect(
      bankDetailsInputSchema.parse({
        kind: 'iban',
        accountName: 'Stiftung Beispiel',
        iban: 'DE89 3704 0044 0532 0130 00',
      }),
    ).toMatchObject({ kind: 'iban', bic: '' });
    expect(
      bankDetailsInputSchema.parse({
        kind: 'international',
        accountName: 'Example University',
        country: 'US',
        bic: 'CHASUS33',
        accountNumber: '000123456789',
        bankCode: '021000021',
      }),
    ).toMatchObject({ kind: 'international', country: 'US' });
  });

  it('refuses an account abroad with no BIC or an unknown country', () => {
    const base = { kind: 'international', accountName: 'X', accountNumber: '12345678' };
    expect(bankDetailsInputSchema.safeParse({ ...base, country: 'US', bic: '' }).success).toBe(
      false,
    );
    expect(
      bankDetailsInputSchema.safeParse({ ...base, country: 'ZZ', bic: 'CHASUS33' }).success,
    ).toBe(false);
  });

  it('refuses a body with no kind', () => {
    expect(
      bankDetailsInputSchema.safeParse({
        accountName: 'Example Trust',
        sortCode: '12-34-56',
        accountNumber: '12345678',
      }).success,
    ).toBe(false);
  });
});
