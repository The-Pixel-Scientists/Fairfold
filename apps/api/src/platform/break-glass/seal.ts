// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The words a member gives for opening a record in an emergency (ADR 0037).
// They are asked not to name anyone, and may anyway, so the text is kept only
// as AES-256-GCM ciphertext: nonce, ciphertext, 16-byte tag. The key is
// derived with HKDF-SHA-256 for this purpose alone from TPS_CONNECT_SECRET,
// which every install that seals anything already has. The grant and tenant
// are bound in, so a value copied to another grant fails to open. The column
// has no room for a key version, so opening tries each one it knows, which
// the tag settles.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

import type { Secret, VersionedSecrets } from '../../config.ts';

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface ReasonPlace {
  readonly tenantId: string;
  readonly grantId: string;
}

export interface ReasonSeal {
  readonly seal: (place: ReasonPlace, text: string) => Buffer;
  /** Null where no key the server has opens it, so a review can still be recorded. */
  readonly open: (place: ReasonPlace, sealed: Buffer) => string | null;
}

const keyFrom = (secret: Secret): Buffer =>
  Buffer.from(hkdfSync('sha256', secret.reveal(), '', 'tps-break-glass-reason', 32));

const bound = ({ tenantId, grantId }: ReasonPlace): Buffer =>
  Buffer.from(['app.break_glass', 'reason_text', grantId, tenantId].join('\0'), 'utf8');

export function reasonSeal({ current: version, versions }: VersionedSecrets): ReasonSeal {
  const current = versions.get(version);
  if (current === undefined) throw new Error('The current connect secret is missing.');
  return {
    seal(place, text) {
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv('aes-256-gcm', keyFrom(current), nonce, {
        authTagLength: TAG_BYTES,
      });
      cipher.setAAD(bound(place));
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([nonce, body, cipher.getAuthTag()]);
    },
    open(place, sealed) {
      const nonce = sealed.subarray(0, NONCE_BYTES);
      const body = sealed.subarray(NONCE_BYTES, sealed.length - TAG_BYTES);
      for (const secret of [current, ...versions.values()]) {
        try {
          const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), nonce, {
            authTagLength: TAG_BYTES,
          });
          decipher.setAAD(bound(place));
          decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
          return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
        } catch {
          // The next key may be the one it was sealed under.
        }
      }
      return null;
    },
  };
}
