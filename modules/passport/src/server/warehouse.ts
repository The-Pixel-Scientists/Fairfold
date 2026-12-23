// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Organisation Profile's contribution to the shared warehouse (ADR 0016,
// #364), read in the caller's transaction: documents at their newest
// version, yearly figures, shares and requests. No person, detail, answer,
// account, title, file or shared content is read at all.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { passportDb, type Tx } from './context.ts';

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

export const passportWarehouse: WarehouseContribution<'passport', Tx> = {
  module: 'passport',
  contractVersion: 1,
  // A merged organisation's requests move to the record that is kept.
  alsoReads: ['party'],
  tables: {
    async passport_document(tx) {
      const rows = await passportDb(tx)
        .selectFrom('passport.document as d')
        .innerJoin('passport.document_kind as k', 'k.id', 'd.kind_id')
        // A document is added with its first version, and numbers never have gaps.
        .innerJoinLateral(
          (eb) =>
            eb
              .selectFrom('passport.document_version as v')
              .select((of) => [
                'v.number',
                of.cast<string | null>('v.approved_on', 'text').as('approved_on'),
                of.cast<string | null>('v.expires_on', 'text').as('expires_on'),
              ])
              .whereRef('v.document_id', '=', 'd.id')
              .orderBy('v.number', 'desc')
              .limit(1)
              .as('newest'),
          (join) => join.onTrue(),
        )
        .select([
          'd.id',
          'k.name as kind',
          'k.needed',
          'newest.number as versions',
          'newest.approved_on',
          'newest.expires_on',
          'd.created_at',
          'd.archived_at',
        ])
        .orderBy('d.created_at')
        .orderBy('d.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
        archived_at: iso(row.archived_at),
      }));
    },
    async passport_year(tx) {
      const rows = await passportDb(tx)
        .selectFrom('passport.profile_year')
        .select((eb) => [
          'id',
          eb.cast<string>('ended_on', 'text').as('ended_on'),
          'currency',
          'income_minor',
          'spending_minor',
          'reserves_minor',
          'employees',
          'volunteers',
          'accounts_checked',
        ])
        .orderBy('ended_on')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        income_minor: Number(row.income_minor),
        spending_minor: Number(row.spending_minor),
        reserves_minor: row.reserves_minor === null ? null : Number(row.reserves_minor),
      }));
    },
    async passport_share(tx) {
      const rows = await passportDb(tx)
        .selectFrom('passport.share as s')
        .innerJoin('passport.funder_connection as c', 'c.id', 's.connection_id')
        .select((eb) => [
          's.id',
          'c.funder_name as funder',
          's.purpose',
          's.status',
          's.opened_at',
          eb.cast<string>('s.closes_on', 'text').as('closes_on'),
          's.decided_at',
          eb
            .selectFrom('passport.share_document as d')
            .select((of) => of.fn.countAll<string>().as('count'))
            .whereRef('d.share_id', '=', 's.id')
            .where('d.document_id', 'is not', null)
            .as('documents'),
        ])
        .orderBy('s.opened_at')
        .orderBy('s.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        opened_at: row.opened_at.toISOString(),
        decided_at: iso(row.decided_at),
        documents: Number(row.documents),
      }));
    },
    async passport_request(tx) {
      const rows = await passportDb(tx)
        .selectFrom('passport.profile_request')
        .select((eb) => [
          'id',
          'organisation_id',
          'application_id',
          'purpose',
          'status',
          'created_at',
          eb.cast<string>('closes_on', 'text').as('closes_on'),
          'opened_at',
          'answered_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
        opened_at: iso(row.opened_at),
        answered_at: iso(row.answered_at),
      }));
    },
  },
};
