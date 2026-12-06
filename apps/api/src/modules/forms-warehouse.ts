// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The forms module's contribution to the shared warehouse (ADR 0016), read in
// the caller's transaction under the tenant's row-level security. It is
// here, not in the module, whose manifest has no dependency on the db
// package. Every form, and every submitted response not marked as spam,
// without its answers. The snapshot leaves both out for a tenant with forms
// switched off.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/forms';
import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

type Tx = Transaction<unknown>;
type Tables = Pick<DB, 'forms.form' | 'forms.response'>;

const iso = (value: Date | string): string => new Date(value).toISOString();
const isoOrNull = (value: Date | string | null): string | null =>
  value === null ? null : iso(value);

export const formsWarehouse: WarehouseContribution<'forms', Tx> = {
  module: 'forms',
  contractVersion: 1,
  tables: {
    async forms_form(tx) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom('forms.form')
        .select([
          'id',
          'title',
          'respondents',
          'opens_at',
          'closes_at',
          'archived_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        title: row.title,
        respondents: row.respondents,
        opens_at: isoOrNull(row.opens_at),
        closes_at: isoOrNull(row.closes_at),
        archived_at: isoOrNull(row.archived_at),
        created_at: iso(row.created_at),
      }));
    },

    async forms_response(tx) {
      const rows = await tx
        .$extendTables<Tables>()
        .selectFrom('forms.response')
        .select([
          'id',
          'form_id',
          'form_version_id',
          'route',
          'respondent_person_id',
          'submitted_at',
        ])
        .where('status', '=', 'submitted')
        .where('spam_marked_at', 'is', null)
        .where('submitted_at', 'is not', null)
        .orderBy('submitted_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        form_id: row.form_id,
        form_version_id: row.form_version_id,
        route: row.route,
        respondent_person_id: row.respondent_person_id,
        submitted_at: iso(row.submitted_at ?? new Date(0)),
      }));
    },
  },
};
