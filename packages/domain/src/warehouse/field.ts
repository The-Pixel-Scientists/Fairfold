// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's own warehouse table (ADR 0016, ADR 0080): each time a
// phone sent work back, so Reporting can say how much is done away from the
// desk, how soon it reaches the record and how often two people changed the
// same answer. Who sent it, on which phone and about which record stay
// behind, as does every answer.

import { column, nullable, type WarehouseTable } from './model.ts';

export const fieldTables = {
  field_submission: {
    module: 'field',
    rows: 'Each send from a phone, whatever became of it, without who sent it or what it said.',
    key: 'id',
    columns: {
      id: column('uuid', 'field.submission.id'),
      // The tool and its word for the record, such as assure.visit.
      record_kind: column('text', 'field.submission.record_kind'),
      // applied, waiting or discarded.
      status: column('text', 'field.submission.status'),
      // How many answers someone else had changed meanwhile.
      clash_count: column('integer', 'field.submission.clashed'),
      photo_count: column('integer', 'field.submission.photo_count'),
      // When the member finished on the phone, by the phone's clock.
      captured_at: column('timestamptz', 'field.submission.captured_at'),
      created_at: column('timestamptz', 'field.submission.created_at'),
      // When a clash was settled; null while it waits, and where there was none.
      settled_at: nullable('timestamptz', 'field.submission.settled_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
