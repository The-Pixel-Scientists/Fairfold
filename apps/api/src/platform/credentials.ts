// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Credentials for another service, which Fairfold has to read back to sign
// in with (ADR 0061, ADR 0073). Each is sealed with AES-256-GCM under a key
// derived from one of the server's secrets, bound to its table, row and
// tenant, and kept with the key's version, so a sealed credential copied to
// another row or tenant does not open. Nothing ever returns one to a
// browser.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import type { VersionedSecrets } from '../config.ts';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface CredentialKeys {
  readonly current: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

/** A sealing key for each version of a server secret, for `purpose` alone. */
export function credentialKeys(secrets: VersionedSecrets, purpose: string): CredentialKeys {
  const derive = (secret: { reveal(): string }) =>
    Buffer.from(hkdfSync('sha256', secret.reveal(), '', purpose, 32));
  return {
    current: secrets.current,
    keys: new Map([...secrets.versions].map(([version, secret]) => [version, derive(secret)])),
  };
}

export interface CredentialPlace {
  /** The table that keeps it, such as `app.warehouse_feed`. */
  readonly table: string;
  readonly rowId: string;
  readonly tenantId: string;
}

const associatedData = ({ table, rowId, tenantId }: CredentialPlace): Buffer =>
  Buffer.from([table, 'credential', rowId, tenantId].join('\0'), 'utf8');

/** The server no longer holds the key version a credential was sealed under. */
export class MissingCredentialKey extends Error {
  constructor() {
    super('No key has that version.');
    this.name = 'MissingCredentialKey';
  }
}

function keyOf(keys: CredentialKeys, version: number): Buffer {
  const key = keys.keys.get(version);
  if (key === undefined) throw new MissingCredentialKey();
  return key;
}

export function sealCredential(
  keys: CredentialKeys,
  place: CredentialPlace,
  credential: string,
): { readonly sealed: Buffer; readonly keyVersion: number } {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keyOf(keys, keys.current), nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(associatedData(place));
  const body = Buffer.concat([cipher.update(credential, 'utf8'), cipher.final()]);
  return { sealed: Buffer.concat([nonce, body, cipher.getAuthTag()]), keyVersion: keys.current };
}

/** The credential sealed for `place`. Throws if it was sealed for anywhere else. */
export function openCredential(
  keys: CredentialKeys,
  place: CredentialPlace,
  sealed: Buffer,
  keyVersion: number,
): string {
  if (sealed.length <= NONCE_BYTES + TAG_BYTES) {
    throw new Error('A sealed credential is too short.');
  }
  const decipher = createDecipheriv(
    'aes-256-gcm',
    keyOf(keys, keyVersion),
    sealed.subarray(0, NONCE_BYTES),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(associatedData(place));
  decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
  const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}
