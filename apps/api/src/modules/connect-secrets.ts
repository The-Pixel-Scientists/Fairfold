// SPDX-License-Identifier: AGPL-3.0-or-later
//
// connect's credentials (ADR 0044, ADR 0055). They live in the API because
// a module's server code does no cryptography of its own: the composition
// passes the handlers what they need (ADR 0016).
//
// A client secret and an access token are 32 random bytes behind the id of
// the tenant they belong to, so the server can find the one tenant to look
// in before it knows who is calling. The tenant in a credential is a claim
// and nothing more: the credential counts only if its SHA-256 hash is found
// under row-level security in that tenant. Only the hash is kept. An agent's
// code and tokens (ADR 0056) are made the same way.
//
// A webhook's signing secret has to be read back to sign with, so it is
// sealed with AES-256-GCM under a key derived from the server's connect
// secret, bound to its tenant and webhook, and kept with the key's version.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
} from 'node:crypto';

export const credentialKinds = {
  secret: 'fcs_',
  token: 'fct_',
  // An agent's (ADR 0056): an authorisation code, an access token and a refresh token.
  code: 'fcc_',
  access: 'fca_',
  refresh: 'fcr_',
  // A member's own calendar link (ADR 0093), which is not connect's: it only makes one the same way.
  calendar: 'fcd_',
  // A referee's link (ADR 0095), which Recruitment's composition makes.
  reference: 'fcf_',
  // The same for a grant applicant's referee (ADR 0117).
  applicantReference: 'fcg_',
} as const;
export type CredentialKind = keyof typeof credentialKinds;

/** How the `Authorization` header of an API client's request starts. */
export const CLIENT_BEARER = `Bearer ${credentialKinds.token}`;

const TENANT_BYTES = 16;
const RANDOM_BYTES = 32;
const BODY = /^[A-Za-z0-9_-]{64}$/;

const uuidBytes = (id: string): Buffer => Buffer.from(id.replaceAll('-', ''), 'hex');
const uuidText = (bytes: Buffer): string => {
  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
};

const hashOf = (value: string): Buffer => createHash('sha256').update(value).digest();

/** A new credential for the tenant: its value, shown once, and the hash to keep. */
export function makeCredential(
  kind: CredentialKind,
  tenantId: string,
): { readonly value: string; readonly hash: Buffer } {
  const body = Buffer.concat([uuidBytes(tenantId), randomBytes(RANDOM_BYTES)]);
  const value = `${credentialKinds[kind]}${body.toString('base64url')}`;
  return { value, hash: hashOf(value) };
}

/** The tenant a credential names and its hash, or null if it is not one of this kind. */
export function readCredential(
  kind: CredentialKind,
  value: string,
): { readonly tenantId: string; readonly hash: Buffer } | null {
  const prefix = credentialKinds[kind];
  if (!value.startsWith(prefix)) return null;
  const body = value.slice(prefix.length);
  if (!BODY.test(body)) return null;
  const bytes = Buffer.from(body, 'base64url');
  if (bytes.length !== TENANT_BYTES + RANDOM_BYTES) return null;
  return { tenantId: uuidText(bytes.subarray(0, TENANT_BYTES)), hash: hashOf(value) };
}

/** The S256 challenge of a PKCE verifier (RFC 7636, section 4.2): its SHA-256, as unpadded base64url. */
export const challengeOf = (verifier: string): string =>
  createHash('sha256').update(verifier, 'ascii').digest('base64url');

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const SIGNING_SECRET_BYTES = 32;
const SIGNING_PREFIX = 'whsec_';

/** The keys that seal signing secrets, by version, and the version that seals new ones. */
export interface SigningKeys {
  readonly current: number;
  readonly keys: ReadonlyMap<number, Buffer>;
}

/** A key for each version of the server's connect secret. */
export function signingKeys(secrets: {
  readonly current: number;
  readonly versions: ReadonlyMap<number, { reveal(): string }>;
}): SigningKeys {
  const derive = (secret: { reveal(): string }) =>
    Buffer.from(hkdfSync('sha256', secret.reveal(), '', 'tps-connect-webhook-secret', 32));
  return {
    current: secrets.current,
    keys: new Map([...secrets.versions].map(([version, secret]) => [version, derive(secret)])),
  };
}

/** Where a sealed signing secret lives, which it is bound to. */
export interface SecretPlace {
  readonly tenantId: string;
  readonly webhookId: string;
}

const associatedData = ({ tenantId, webhookId }: SecretPlace): Buffer =>
  Buffer.from(['connect.webhook', 'secret', webhookId, tenantId].join('\0'), 'utf8');

function keyOf(keys: SigningKeys, version: number): Buffer {
  const key = keys.keys.get(version);
  if (key === undefined) throw new Error(`No connect key has version ${String(version)}.`);
  return key;
}

/** A new signing secret in the Standard Webhooks form: its value, shown once, and its sealed bytes. */
export function makeSigningSecret(
  keys: SigningKeys,
  place: SecretPlace,
): { readonly value: string; readonly sealed: Buffer; readonly keyVersion: number } {
  const secret = randomBytes(SIGNING_SECRET_BYTES);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', keyOf(keys, keys.current), nonce, {
    authTagLength: TAG_BYTES,
  });
  cipher.setAAD(associatedData(place));
  const body = Buffer.concat([cipher.update(secret), cipher.final()]);
  return {
    value: `${SIGNING_PREFIX}${secret.toString('base64')}`,
    sealed: Buffer.concat([nonce, body, cipher.getAuthTag()]),
    keyVersion: keys.current,
  };
}

/** The signing key sealed for `place`. Throws if it was sealed for anywhere else. */
export function openSigningSecret(
  keys: SigningKeys,
  place: SecretPlace,
  sealed: Buffer,
  keyVersion: number,
): Buffer {
  if (sealed.length <= NONCE_BYTES + TAG_BYTES) {
    throw new Error('A sealed signing secret is too short.');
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
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

/**
 * The Standard Webhooks signature of one message: HMAC-SHA-256 over
 * `<id>.<timestamp>.<body>`, as `v1,<base64>`. A receiver recomputes it with
 * its copy of the secret and compares in constant time.
 */
export function signMessage(key: Buffer, id: string, timestamp: number, body: string): string {
  const mac = createHmac('sha256', key).update(`${id}.${String(timestamp)}.${body}`);
  return `v1,${mac.digest('base64')}`;
}
