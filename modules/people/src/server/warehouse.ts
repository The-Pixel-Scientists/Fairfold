// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The people module's contribution to the shared warehouse (ADR 0016, ADR
// 0077): jobs, applications, each move, interviews and offers, read in the
// caller's transaction. An application goes without who made it, so nothing
// in the warehouse says who applied for a job, and no score, comment, pay or
// equality answer goes at all.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { iso, isoOrNull, peopleDb, type Tx } from './context.ts';

export const peopleWarehouse: WarehouseContribution<'people', Tx> = {
  module: 'people',
  contractVersion: 1,
  tables: {
    async vacancy(tx) {
      const rows = await peopleDb(tx)
        .selectFrom('people.vacancy as v')
        .leftJoin('people.list_item as c', 'c.id', 'v.contract_id')
        .select([
          'v.id',
          'v.title',
          'v.reference',
          'v.status',
          'v.posts',
          'c.name as contract',
          'v.closes_at',
          'v.opened_at',
          'v.closed_at',
          'v.created_at',
        ])
        .orderBy('v.created_at')
        .orderBy('v.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        closes_at: isoOrNull(row.closes_at),
        opened_at: isoOrNull(row.opened_at),
        closed_at: isoOrNull(row.closed_at),
        created_at: iso(row.created_at),
      }));
    },
    async job_application(tx) {
      const rows = await peopleDb(tx)
        .selectFrom('people.candidate as c')
        .innerJoin('people.stage as s', 's.id', 'c.stage_id')
        .leftJoin('people.list_item as h', 'h.id', 'c.heard_id')
        .select([
          'c.id',
          'c.vacancy_id',
          'c.source',
          'h.name as heard',
          's.name as stage',
          's.kind as stage_kind',
          'c.applied_at',
          'c.ended_at',
        ])
        .orderBy('c.applied_at')
        .orderBy('c.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        applied_at: iso(row.applied_at),
        ended_at: isoOrNull(row.ended_at),
      }));
    },
    async job_application_move(tx) {
      const rows = await peopleDb(tx)
        .selectFrom('people.stage_move as m')
        .innerJoin('people.stage as s', 's.id', 'm.to_stage_id')
        .leftJoin('people.list_item as r', 'r.id', 'm.reason_id')
        .select([
          'm.id',
          'm.candidate_id as application_id',
          's.name as stage',
          's.kind as stage_kind',
          'r.name as reason',
          'm.created_at',
        ])
        .orderBy('m.created_at')
        .orderBy('m.id')
        .execute();
      return rows.map((row) => ({ ...row, created_at: iso(row.created_at) }));
    },
    async job_interview(tx) {
      const rows = await peopleDb(tx)
        .selectFrom('people.slot')
        .select(['id', 'vacancy_id', 'candidate_id as application_id', 'starts_at', 'outcome'])
        .orderBy('starts_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, starts_at: iso(row.starts_at) }));
    },
    async job_offer(tx) {
      const rows = await peopleDb(tx)
        .selectFrom('people.offer')
        .select((eb) => [
          'id',
          'candidate_id as application_id',
          'status',
          eb.cast<string | null>('starts_on', 'text').as('starts_on'),
          'answered_at as replied_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        replied_at: isoOrNull(row.replied_at),
        created_at: iso(row.created_at),
      }));
    },
  },
};
