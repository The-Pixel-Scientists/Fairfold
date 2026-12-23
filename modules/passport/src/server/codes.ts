// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The code a funder gives an organisation (ADR 0084): 100 bits as 20
// characters that are hard to mistake for each other when read aloud. Only
// its SHA-256 hash is kept, so nobody can read one back.

/** Crockford's base 32, which leaves out I, L, O and U. */
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LENGTH = 20;

/** How long a code works, unless the request closes first. */
export const CODE_DAYS = 14;

export const hashCode = async (code: string): Promise<Buffer> =>
  Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code)));

/** A new code, with its hash and in fives as it is shown. */
export async function newCode(): Promise<{ readonly shown: string; readonly hash: Buffer }> {
  // 256 is a whole number of 32s, so every letter is as likely as the next.
  const bytes = crypto.getRandomValues(new Uint8Array(LENGTH));
  const code = Array.from(bytes, (byte) => LETTERS[byte % LETTERS.length]).join('');
  return { shown: code.match(/.{5}/g)?.join('-') ?? code, hash: await hashCode(code) };
}
