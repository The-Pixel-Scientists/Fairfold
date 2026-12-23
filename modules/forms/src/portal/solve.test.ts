// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, it } from 'vitest';

import { leadingZeroBits, PROOF_SOLUTIONS, proofMessage, proofSchema } from '../contracts/index.ts';
import { findNonces } from './solve.ts';

const CHALLENGE = `${'a'.repeat(60)}.${'b'.repeat(42)}A`;

describe('findNonces', () => {
  it('finds one nonce for each index, each making the hash start with the zero bits', async () => {
    const nonces = await findNonces(CHALLENGE, 4);

    expect(nonces).toHaveLength(PROOF_SOLUTIONS);
    for (const [index, nonce] of nonces.entries()) {
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(proofMessage(CHALLENGE, index, nonce)),
      );
      expect(leadingZeroBits(new Uint8Array(digest))).toBeGreaterThanOrEqual(4);
    }
  });

  it('finds the lowest nonce for each index, however many it tries at once', async () => {
    const lowest: number[] = [];
    for (let index = 0; index < PROOF_SOLUTIONS; index += 1) {
      for (let nonce = 0; lowest.length === index; nonce += 1) {
        const message = new TextEncoder().encode(proofMessage(CHALLENGE, index, nonce));
        const digest = await crypto.subtle.digest('SHA-256', message);
        if (leadingZeroBits(new Uint8Array(digest)) >= 8) lowest.push(nonce);
      }
    }

    // Some are past the first batch, so the search has to go on to the next.
    expect(Math.max(...lowest)).toBeGreaterThan(64);
    expect(await findNonces(CHALLENGE, 8)).toEqual(lowest);
  });

  it('makes a proof the contract accepts', async () => {
    const proof = { challenge: CHALLENGE, nonces: await findNonces(CHALLENGE, 4) };

    expect(proofSchema.safeParse(proof).success).toBe(true);
  });
});
