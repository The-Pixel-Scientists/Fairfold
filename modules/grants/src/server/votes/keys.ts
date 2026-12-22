// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Voters' keys (ADR 0068). A link carries 32 random bytes, a printed code 12
// characters from an alphabet with no lookalikes. The database keeps a
// SHA-256 of either and never the key, which is random enough that a slow
// hash would add nothing.

import { createHash, randomBytes, randomInt } from 'node:crypto';

import { CODE_ALPHABET, CODE_LENGTH, isLinkKey, readCode } from '../../contracts/index.ts';

const hash = (key: string): Buffer => createHash('sha256').update(key, 'utf8').digest();

export interface NewKey {
  readonly key: string;
  readonly hash: Buffer;
}

export function newLinkKey(): NewKey {
  const key = randomBytes(32).toString('base64url');
  return { key, hash: hash(key) };
}

/** A code, printed in groups of four: `K7QM-3XRW-9TBE`. */
export function newCode(): NewKey {
  const code = Array.from(
    { length: CODE_LENGTH },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join('');
  return { key: code.replace(/(.{4})(?=.)/g, '$1-'), hash: hash(code) };
}

/** The hash to look a voter up by, or null for something that was never a key. */
export function hashOf(typed: string): Buffer | null {
  if (isLinkKey(typed)) return hash(typed);
  const code = readCode(typed);
  return code === null ? null : hash(code);
}

/** One address, one voter: lower case, and without the `+tag` one inbox can have many of. */
export function emailKey(email: string): string {
  const lower = email.trim().toLowerCase();
  const at = lower.lastIndexOf('@');
  const name = lower.slice(0, at);
  const plus = name.indexOf('+');
  return `${plus > 0 ? name.slice(0, plus) : name}${lower.slice(at)}`;
}
