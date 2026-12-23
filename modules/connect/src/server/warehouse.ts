// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What Integrations sends to the shared warehouse (ADR 0016, ADR 0082):
// each proposed change by its kind, state and times, read in the caller's
// transaction. The record, the words and the people stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { connectDb, isoOrNull, type Tx } from './context.ts';

export const connectWarehouse: WarehouseContribution<'connect', Tx> = {
  module: 'connect',
  contractVersion: 1,
  tables: {
    async agent_proposal(tx) {
      const rows = await connectDb(tx)
        .selectFrom('connect.agent_proposal')
        .select(['id', 'tool', 'state', 'created_at', 'expires_at', 'settled_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        tool: row.tool,
        state: row.state,
        created_at: row.created_at.toISOString(),
        expires_at: row.expires_at.toISOString(),
        settled_at: isoOrNull(row.settled_at),
      }));
    },
  },
};
