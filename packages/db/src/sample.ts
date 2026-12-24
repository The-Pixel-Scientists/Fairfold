// SPDX-License-Identifier: AGPL-3.0-or-later
//
// How Fairfold picks a random sample of records to check: each record's rank
// is the SHA-256 of the seed, a colon and its id, and the lowest ranks are
// taken. The seed is kept with the sample, so anyone with it and the ids can
// draw the same sample again with any SHA-256 tool. Stored samples call this
// method sha256_rank_v1, so a change to it needs a name of its own.

/** The rank of a record in a draw, in hex. */
export async function rankOf(seed: string, id: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${seed}:${id}`),
  );
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The records a draw takes, in order: the lowest ranks first. */
export async function drawSample(
  seed: string,
  ids: readonly string[],
  size: number,
): Promise<string[]> {
  const ranked = await Promise.all(ids.map(async (id) => ({ id, rank: await rankOf(seed, id) })));
  return ranked
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .slice(0, size)
    .map((entry) => entry.id);
}

/** A random seed for a draw: 24 lower-case hex characters. */
export const randomSeed = (): string =>
  [...globalThis.crypto.getRandomValues(new Uint8Array(12))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
