// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The bytes of a copied file (ADR 0084, migration 0421), for passport's
// document copy job. The database has already made the copy's row, clean as
// the original is and with its hash, and named the key it is stored under.
// The caller read the original through job-read.ts, which checked it
// against that hash and scanned it again if it was due. A copy goes into
// another tenant's folder, so the key is the database's and never built
// here; anything that is not a clean object's key is refused.

import { SafeError } from '../../serialize-error.ts';
import type { Storage } from './storage.ts';

const CLEAN_KEY =
  /^clean\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** What a job holds of the file service to store a copy's bytes. */
export interface JobCopies {
  keep(key: string, bytes: Uint8Array): Promise<void>;
}

export function jobCopies(storage: Pick<Storage, 'put'>): JobCopies {
  return {
    async keep(key, bytes) {
      if (!CLEAN_KEY.test(key)) throw new SafeError('The copy has no key it can be stored under.');
      await storage.put(key, bytes);
    },
  };
}
