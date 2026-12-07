// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import {
  fingerprintForDemo,
  sealForDemo,
} from '../../../../packages/db/seed/scenarios/demo/bank.ts';
import { fingerprint, open, seal, type BankDetailKeys, type Place } from './finance-seal.ts';

const keys: BankDetailKeys = {
  current: 2,
  secrets: new Map([
    [1, 'a'.repeat(32)],
    [2, 'b'.repeat(32)],
  ]),
};
const place: Place = {
  column: 'account_number',
  versionId: '0d0f6f0e-1111-4111-8111-000000000001',
  tenantId: '0d0f6f0e-2222-4222-8222-000000000002',
};

describe('sealed bank details', () => {
  it('open only for the row, column and tenant they were sealed for', () => {
    const sealed = seal(keys, place, '12345678');
    expect(sealed.includes(Buffer.from('12345678'))).toBe(false);
    expect(open(keys, place, sealed, 2)).toBe('12345678');
    expect(() => open(keys, { ...place, column: 'sort_code' }, sealed, 2)).toThrow();
    expect(() => open(keys, { ...place, tenantId: place.versionId }, sealed, 2)).toThrow();
    expect(() => open(keys, { ...place, versionId: place.tenantId }, sealed, 2)).toThrow();
  });

  it('open under the key version that sealed them, and no other', () => {
    const old = seal({ ...keys, current: 1 }, place, 'Example Trust');
    expect(open(keys, place, old, 1)).toBe('Example Trust');
    expect(() => open(keys, place, old, 2)).toThrow();
    expect(() => open(keys, place, old, 3)).toThrow('No bank details key has version 3.');
  });

  it('are sealed differently each time', () => {
    expect(seal(keys, place, '12345678').equals(seal(keys, place, '12345678'))).toBe(false);
  });

  it('refuse a value that was cut short or changed', () => {
    const sealed = seal(keys, place, '12345678');
    expect(() => open(keys, place, sealed.subarray(0, 20), 2)).toThrow();
    const changed = Buffer.from(sealed);
    changed[14] = (changed[14] ?? 0) ^ 1;
    expect(() => open(keys, place, changed, 2)).toThrow();
  });
});

describe('fingerprint', () => {
  const account = { sortCode: '123456', accountNumber: '12345678', rollNumber: '' };

  it('is the same for the same account in one tenant, and 32 bytes', () => {
    const one = fingerprint(keys, place.tenantId, account);
    expect(one).toHaveLength(32);
    expect(one.equals(fingerprint(keys, place.tenantId, { ...account }))).toBe(true);
    expect(
      one.equals(fingerprint(keys, place.tenantId, { ...account, accountNumber: '12345679' })),
    ).toBe(false);
  });

  it('never matches across tenants', () => {
    expect(
      fingerprint(keys, place.tenantId, account).equals(
        fingerprint(keys, place.versionId, account),
      ),
    ).toBe(false);
  });

  it('reads a roll number in any case as the same', () => {
    expect(
      fingerprint(keys, place.tenantId, { ...account, rollNumber: 'ab12' }).equals(
        fingerprint(keys, place.tenantId, { ...account, rollNumber: 'AB12' }),
      ),
    ).toBe(true);
  });

  it('open as the demo seed seals them, which keeps its own copy of the scheme', () => {
    const secret = 'c'.repeat(32);
    const demo: BankDetailKeys = { current: 1, secrets: new Map([[1, secret]]) };
    expect(open(demo, place, sealForDemo(secret, place, '12345678'), 1)).toBe('12345678');
    expect(fingerprintForDemo(secret, place.tenantId, '009901', '12345678')).toEqual(
      fingerprint(demo, place.tenantId, {
        sortCode: '009901',
        accountNumber: '12345678',
        rollNumber: '',
      }),
    );
  });
});
