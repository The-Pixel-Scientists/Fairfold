// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A file on a page anyone can open (ADR 0071). The caller finds the stored
// object through one of the approved public functions, which answers only for
// a clean, kept file that the page shows, and this reads its bytes and checks
// them against the hash taken when they were scanned. Unlike a download by a
// member it doesn't scan again when clamd has new signatures (ADR 0030): the
// request has no tenant to record a verdict in. A member who opens the same
// file has it scanned again, and one that fails is withheld, which the
// function then no longer answers for.

import { createHash } from 'node:crypto';

import { readAll, type Storage } from './storage.ts';

/** Where a public function says a clean file is, and what it was when it was scanned. */
export interface StoredFile {
  readonly storageKey: string;
  readonly bytes: number;
  readonly sha256: Buffer;
}

export interface PublicFiles {
  /** The file's bytes, or null when they are gone or not what was scanned. */
  read(file: StoredFile): Promise<Buffer | null>;
}

export function publicFiles(storage: Pick<Storage, 'get'>): PublicFiles {
  return {
    async read({ storageKey, bytes: size, sha256 }) {
      const object = await storage.get(storageKey);
      if (object === null) return null;
      const bytes = await readAll(object, size);
      return bytes !== null && createHash('sha256').update(bytes).digest().equals(sha256)
        ? bytes
        : null;
    },
  };
}
