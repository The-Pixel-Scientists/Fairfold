// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The cryptography Payments' handlers are given (ADR 0016: a module's server
// imports no cryptography of its own).
//
// Bank details at rest (ADR 0043): each value is kept only as AES-256-GCM
// ciphertext, under a key HKDF-SHA-256 derives for this purpose alone from
// the bank details secret, which is no other secret's. Each value has a
// random 96-bit nonce, and its table, column, row id and tenant id as
// associated data, so a value copied to another row, column or tenant fails
// to open. The row records the key version beside it. A sealed value is the
// nonce, the ciphertext and the 16-byte tag.
//
// The fingerprint finds the same account under two payees without opening
// either: an HMAC-SHA-256 of the sort code, account number and roll number
// under a key derived for one tenant, so fingerprints never match across
// tenants. Fingerprints made under different key versions do not compare.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

import type { BankDetailsVault, SealedPlace } from '@pixel-scientists/finance/server';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const TABLE = 'finance.bank_account_version';

/** The bank details secret by key version, and the version that seals new values. */
export interface BankDetailKeys {
  readonly current: number;
  readonly secrets: ReadonlyMap<number, string>;
}

/** Where a sealed value lives, which it is bound to. */
export type Place = SealedPlace;

const derive = (secret: string, salt: string, info: string): Buffer =>
  Buffer.from(hkdfSync('sha256', secret, salt, info, 32));

function secretOf(keys: BankDetailKeys, version: number): string {
  const secret = keys.secrets.get(version);
  if (secret === undefined) {
    throw new Error(`No bank details key has version ${String(version)}.`);
  }
  return secret;
}

const sealingKey = (keys: BankDetailKeys, version: number): Buffer =>
  derive(secretOf(keys, version), '', 'tps-finance-bank-details');

const associatedData = ({ column, versionId, tenantId }: Place): Buffer =>
  Buffer.from([TABLE, column, versionId, tenantId].join('\0'), 'utf8');

/** Seal `value` for `place` under the current key. */
export function seal(keys: BankDetailKeys, place: Place, value: string): Buffer {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', sealingKey(keys, keys.current), nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(associatedData(place));
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, body, cipher.getAuthTag()]);
}

/** Open a value sealed for `place` under the key of `keyVersion`. Throws if it was sealed for anywhere else. */
export function open(
  keys: BankDetailKeys,
  place: Place,
  sealed: Buffer,
  keyVersion: number,
): string {
  if (sealed.length < NONCE_BYTES + TAG_BYTES) throw new Error('A sealed value is too short.');
  const decipher = createDecipheriv(
    'aes-256-gcm',
    sealingKey(keys, keyVersion),
    sealed.subarray(0, NONCE_BYTES),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(associatedData(place));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

/** The fingerprint of an account in one tenant, under the current key: 32 bytes. */
export function fingerprint(
  keys: BankDetailKeys,
  tenantId: string,
  account: {
    readonly sortCode: string;
    readonly accountNumber: string;
    readonly rollNumber: string;
  },
): Buffer {
  const key = derive(secretOf(keys, keys.current), tenantId, 'tps-finance-bank-fingerprint');
  return createHmac('sha256', key)
    .update([account.sortCode, account.accountNumber, account.rollNumber.toUpperCase()].join('\0'))
    .digest();
}

/** The keys as Payments' handlers use them, which never see a key. */
export function bankDetailsVault(keys: BankDetailKeys): BankDetailsVault {
  return {
    current: keys.current,
    seal: (place, value) => seal(keys, place, value),
    open: (place, sealed, keyVersion) => open(keys, place, sealed, keyVersion),
    fingerprint: (tenantId, account) => fingerprint(keys, tenantId, account),
  };
}

/** The SHA-256 of a payment file's bytes. */
export const sha256 = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();
