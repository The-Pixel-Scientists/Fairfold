// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import type { VersionedSecrets } from '../config.ts';
import {
  credentialKeys,
  MissingCredentialKey,
  openCredential,
  sealCredential,
} from './credentials.ts';

const secrets = (current: number, ...versions: number[]): VersionedSecrets =>
  ({
    current,
    versions: new Map(
      versions.map((version) => [
        version,
        { reveal: () => `synthetic-secret-${String(version)}-0123456789abcdef` },
      ]),
    ),
  }) as unknown as VersionedSecrets;

const place = { table: 'finance.accounts_link', rowId: 'row-1', tenantId: 'tenant-1' };
const keys = credentialKeys(secrets(1, 1), 'a purpose');

describe('a sealed credential', () => {
  it('opens for the place it was sealed for', () => {
    const { sealed, keyVersion } = sealCredential(keys, place, 'synthetic');
    expect(keyVersion).toBe(1);
    expect(sealed.toString('utf8')).not.toContain('synthetic');
    expect(openCredential(keys, place, sealed, 1)).toBe('synthetic');
  });

  it.each([
    ['another table', { ...place, table: 'app.warehouse_feed' }],
    ['another row', { ...place, rowId: 'row-2' }],
    ['another tenant', { ...place, tenantId: 'tenant-2' }],
  ])('does not open for %s', (_what, elsewhere) => {
    const { sealed } = sealCredential(keys, place, 'synthetic');
    expect(() => openCredential(keys, elsewhere, sealed, 1)).toThrow();
  });

  it('does not open under a key made for another purpose', () => {
    const { sealed } = sealCredential(keys, place, 'synthetic');
    const others = credentialKeys(secrets(1, 1), 'another purpose');
    expect(() => openCredential(others, place, sealed, 1)).toThrow();
  });

  it('opens under an older key while the server holds it, and says when it does not', () => {
    const { sealed } = sealCredential(keys, place, 'synthetic');
    const turned = credentialKeys(secrets(2, 1, 2), 'a purpose');
    expect(openCredential(turned, place, sealed, 1)).toBe('synthetic');
    const dropped = credentialKeys(secrets(2, 2), 'a purpose');
    expect(() => openCredential(dropped, place, sealed, 1)).toThrow(MissingCredentialKey);
  });

  it('refuses what is too short to be one', () => {
    expect(() => openCredential(keys, place, Buffer.alloc(20), 1)).toThrow();
  });
});
