// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The snapshot as buildSnapshot() writes it for a tenant with no history
// yet, built with no database: each row as its first version. For unit
// tests; the integration tests run the real one.

import { readTables } from '../src/platform/warehouse/history.ts';
import { writeScript } from '../src/platform/warehouse/script.ts';
import {
  firstVersions,
  publishTables,
  type buildSnapshot,
} from '../src/platform/warehouse/snapshot.ts';

export const offlineSnapshot: typeof buildSnapshot = async (tx, input) => {
  const tables = await readTables(tx, input.contributions, input.tenant);
  const written = writeScript({
    tenantId: input.tenantId,
    at: input.at,
    tables: publishTables({
      all: firstVersions(tables, input.classification, input.at),
      tenant: input.tenant,
      classification: input.classification,
    }),
    maxBytes: input.maxBytes,
  });
  return { ...written, personal: false };
};
