// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The browser check before an anonymous response is sent (ADR 0036): 16 small
// puzzles, each a nonce that makes the SHA-256 of the challenge, its index
// and the nonce start with enough zero bits. Web Crypto only, no third-party
// script, and no puzzle for the person to see or solve.

import { leadingZeroBits, PROOF_SOLUTIONS, proofMessage } from '../contracts/index.ts';

const MAX_NONCE = 0xffff_ffff;

/**
 * Nonces hashed at once. A hash is a trip to another thread and back, which in
 * Firefox and Safari takes far longer than the hash does, so waiting for each
 * one in turn made the check take 9 to 16 seconds in Firefox.
 */
const AT_ONCE = 64;

/** One nonce for each index, the lowest that works. Slow by design, so it runs in a worker. */
export async function findNonces(challenge: string, difficulty: number): Promise<number[]> {
  const encoder = new TextEncoder();
  const solves = async (index: number, nonce: number): Promise<boolean> => {
    const message = encoder.encode(proofMessage(challenge, index, nonce));
    const digest = await crypto.subtle.digest('SHA-256', message);
    return leadingZeroBits(new Uint8Array(digest)) >= difficulty;
  };
  const nonces: number[] = [];
  for (let index = 0; index < PROOF_SOLUTIONS; index += 1) {
    let found = -1;
    for (let first = 0; first <= MAX_NONCE && found < 0; first += AT_ONCE) {
      const tried = Array.from({ length: AT_ONCE }, (_, place) => solves(index, first + place));
      const place = (await Promise.all(tried)).indexOf(true);
      if (place >= 0) found = first + place;
    }
    if (found < 0) throw new Error('No solution found.');
    nonces.push(found);
  }
  return nonces;
}
