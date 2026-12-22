// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Voters' keys (ADR 0068). A link carries 32 random bytes, a printed code 12
// characters from an alphabet with no lookalikes. The database keeps a
// SHA-256 of either and never the key, which is random enough that a slow
// hash would add nothing.

import { CODE_ALPHABET, CODE_LENGTH, isLinkKey, readCode } from '../../contracts/index.ts';

const { crypto } = globalThis;

export const sha256 = async (text: string): Promise<Buffer> =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

export interface NewKey {
  readonly key: string;
  readonly hash: Buffer;
}

export async function newLinkKey(): Promise<NewKey> {
  const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  return { key, hash: await sha256(key) };
}

/** A code, printed in groups of four: `K7QM-3XRW-9TBE`. */
export async function newCode(): Promise<NewKey> {
  // The alphabet has 32 characters, so 256 divides by it and none comes up more often.
  const code = Array.from(
    crypto.getRandomValues(new Uint8Array(CODE_LENGTH)),
    (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length],
  ).join('');
  return { key: code.replace(/(.{4})(?=.)/g, '$1-'), hash: await sha256(code) };
}

/** The hash to look a voter up by, or null for something that was never a key. */
export async function hashOf(typed: string): Promise<Buffer | null> {
  if (isLinkKey(typed)) return sha256(typed);
  const code = readCode(typed);
  return code === null ? null : sha256(code);
}

/** One address, one voter: lower case, and without the `+tag` one inbox can have many of. */
export function emailKey(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  const name = lower.slice(0, at);
  const plus = name.indexOf('+');
  return `${plus > 0 ? name.slice(0, plus) : name}${lower.slice(at)}`;
}
