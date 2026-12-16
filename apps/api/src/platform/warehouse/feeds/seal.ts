// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A warehouse feed's credential (ADR 0061): a BigQuery service account key
// or a PostgreSQL password, which Fairfold has to read back to send with.
// It is sealed with AES-256-GCM under a key derived from the server's
// warehouse secret, bound to its tenant and feed, and kept with the key's
// version, so a sealed credential copied to another feed or tenant does not
// open. Nothing ever returns it to a browser.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import type { VersionedSecrets } from '../../../config.ts';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface FeedKeys {
  readonly current: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

/** A sealing key for each version of the server's warehouse secret. */
export function feedKeys(secrets: VersionedSecrets): FeedKeys {
  const derive = (secret: { reveal(): string }) =>
    Buffer.from(hkdfSync('sha256', secret.reveal(), '', 'tps-warehouse-feed-credential', 32));
  return {
    current: secrets.current,
    keys: new Map([...secrets.versions].map(([version, secret]) => [version, derive(secret)])),
  };
}

export interface FeedPlace {
  readonly tenantId: string;
  readonly feedId: string;
}

const associatedData = ({ tenantId, feedId }: FeedPlace): Buffer =>
  Buffer.from(['app.warehouse_feed', 'credential', feedId, tenantId].join('\0'), 'utf8');

function keyOf(keys: FeedKeys, version: number): Buffer {
  const key = keys.keys.get(version);
  if (key === undefined) throw new MissingFeedKey();
  return key;
}

/** The server no longer holds the key version a credential was sealed under. */
export class MissingFeedKey extends Error {
  constructor() {
    super('No warehouse key has that version.');
    this.name = 'MissingFeedKey';
  }
}

export function sealCredential(
  keys: FeedKeys,
  place: FeedPlace,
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
  keys: FeedKeys,
  place: FeedPlace,
  sealed: Buffer,
  keyVersion: number,
): string {
  if (sealed.length <= NONCE_BYTES + TAG_BYTES)
    throw new Error('A sealed credential is too short.');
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
