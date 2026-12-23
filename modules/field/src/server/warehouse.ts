// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's contribution to the shared warehouse (ADR 0016, ADR
// 0080): each send, by its kind, state and times, read in the caller's
// transaction. Who sent it, on which phone, about which record and what it
// said all stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { fieldDb, isoOrNull, type Tx } from './context.ts';

export const fieldWarehouse: WarehouseContribution<'field', Tx> = {
  module: 'field',
  contractVersion: 1,
  tables: {
    async field_submission(tx) {
      const rows = await fieldDb(tx)
        .selectFrom('field.submission')
        .select([
          'id',
          'record_kind',
          'status',
          'clashed',
          'photo_count',
          'captured_at',
          'created_at',
          'settled_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        record_kind: row.record_kind,
        status: row.status,
        clash_count: row.clashed.length,
        photo_count: row.photo_count,
        captured_at: row.captured_at.toISOString(),
        created_at: row.created_at.toISOString(),
        settled_at: isoOrNull(row.settled_at),
      }));
    },
  },
};
