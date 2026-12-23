// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { Secret } from '../../../config.ts';
import { MissingCredentialKey } from '../../credentials.ts';
import { feedKeys, openCredential, sealCredential } from './seal.ts';

const keys = feedKeys({
  current: 2,
  versions: new Map([
    [1, new Secret('a'.repeat(32))],
    [2, new Secret('b'.repeat(32))],
  ]),
});
const place = {
  tenantId: '0190a2f0-0000-7000-8000-000000000001',
  feedId: '0190a2f0-0000-7000-8000-000000000002',
};

describe('a feed credential', () => {
  it('opens for the place it was sealed for, under the current key version', () => {
    const { sealed, keyVersion } = sealCredential(keys, place, 'correct horse battery staple');
    expect(keyVersion).toBe(2);
    expect(sealed.toString('utf8')).not.toContain('correct horse');
    expect(openCredential(keys, place, sealed, keyVersion)).toBe('correct horse battery staple');
  });

  it('does not open for another feed or tenant, or under another key version', () => {
    const { sealed, keyVersion } = sealCredential(keys, place, 'a password');
    expect(() =>
      openCredential(keys, { ...place, feedId: '0190a2f0-0000-7000-8000-000000000003' }, sealed, 2),
    ).toThrow();
    expect(() =>
      openCredential(
        keys,
        { ...place, tenantId: '0190a2f0-0000-7000-8000-000000000004' },
        sealed,
        2,
      ),
    ).toThrow();
    expect(() => openCredential(keys, place, sealed, 1)).toThrow();
    expect(() => openCredential(keys, place, sealed, 3)).toThrow(MissingCredentialKey);
    expect(openCredential(keys, place, sealed, keyVersion)).toBe('a password');
  });

  it('seals the same credential differently each time', () => {
    const one = sealCredential(keys, place, 'same');
    const two = sealCredential(keys, place, 'same');
    expect(one.sealed.equals(two.sealed)).toBe(false);
  });
});
