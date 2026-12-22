// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Due Diligence's contribution to the shared warehouse (ADR 0016, #370):
// register checks, sanctions screenings and how their matches were decided,
// checklists and their progress, visits, risk ratings and entered income,
// read in the caller's transaction. A screened person is counted and never
// identified: the id is left out here, before anything is written. Names,
// answers, findings, files and who did a check stay behind.

import type { Transaction } from '@pixel-scientists/db';
import type { DB } from '@pixel-scientists/db/generated/assure';
import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';
import { organisationIds } from '@pixel-scientists/party/server';

type Tx = Transaction<unknown>;

type Tables = Pick<DB, keyof DB>;

const db = (tx: Tx) => tx.$extendTables<Tables>();

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

/** A whole amount pg returns as text. */
const amount = (value: string | null): number | null => (value === null ? null : Number(value));

export const assureWarehouse: WarehouseContribution<'assure', Tx> = {
  module: 'assure',
  alsoReads: ['party'],
  contractVersion: 1,
  tables: {
    async assure_register_check(tx) {
      const rows = await db(tx)
        .selectFrom('assure.lookup_snapshot')
        .select((eb) => [
          'id',
          'organisation_id',
          'registry',
          'outcome',
          'registry_status',
          eb.cast<string | null>('accounts_period_end', 'text').as('accounts_period_end'),
          'income_minor',
          'income_currency',
          'expenditure_minor',
          'expenditure_currency',
          'accounts_overdue',
          'fetched_at',
          eb.fn
            .agg<string>('row_number')
            .over((over) =>
              over
                .partitionBy(['organisation_id', 'registry'])
                .orderBy('fetched_at', 'desc')
                .orderBy('id', 'desc'),
            )
            .as('place'),
        ])
        .orderBy('fetched_at')
        .orderBy('id')
        .execute();
      return rows.map(({ place, ...row }) => ({
        ...row,
        income_minor: amount(row.income_minor),
        expenditure_minor: amount(row.expenditure_minor),
        fetched_at: row.fetched_at.toISOString(),
        latest: Number(place) === 1,
      }));
    },
    async assure_screening(tx) {
      const organisations = await organisationIds(tx);
      const rows = await db(tx)
        .selectFrom('assure.screening_run as r')
        .select([
          'r.id',
          'r.party_id',
          'r.trigger',
          'r.status',
          'r.names_screened',
          'r.matches_raised',
          'r.created_at',
          'r.completed_at',
        ])
        .orderBy('r.created_at')
        .orderBy('r.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        party_kind: organisations.has(row.party_id) ? 'organisation' : 'person',
        organisation_id: organisations.has(row.party_id) ? row.party_id : null,
        trigger: row.trigger,
        status: row.status,
        names_screened: row.names_screened,
        matches_raised: row.matches_raised,
        created_at: row.created_at.toISOString(),
        completed_at: iso(row.completed_at),
      }));
    },
    async assure_screening_match(tx) {
      const rows = await db(tx)
        .selectFrom('assure.screening_match as m')
        .leftJoinLateral(
          (eb) =>
            eb
              .selectFrom('assure.match_decision as d')
              .select(['d.outcome', 'd.reason_code', 'd.decided_at'])
              .whereRef('d.match_id', '=', 'm.id')
              .orderBy('d.decided_at', 'desc')
              .orderBy('d.id', 'desc')
              .limit(1)
              .as('newest'),
          (join) => join.onTrue(),
        )
        .select([
          'm.id',
          'm.run_id',
          'm.created_at',
          'newest.outcome',
          'newest.reason_code',
          'newest.decided_at',
        ])
        .orderBy('m.created_at')
        .orderBy('m.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        screening_id: row.run_id,
        raised_at: row.created_at.toISOString(),
        outcome: row.outcome,
        reason: row.reason_code,
        decided_at: iso(row.decided_at),
      }));
    },
    async assure_checklist(tx) {
      const rows = await db(tx)
        .selectFrom('assure.checklist')
        .select(['id', 'name', 'programme_id', 'archived_at', 'created_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        archived_at: iso(row.archived_at),
        created_at: row.created_at.toISOString(),
      }));
    },
    async assure_checklist_response(tx) {
      const rows = await db(tx)
        .selectFrom('assure.checklist_response')
        .select(['id', 'checklist_id', 'application_id', 'created_at', 'completed_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        checklist_id: row.checklist_id,
        application_id: row.application_id,
        started_at: row.created_at.toISOString(),
        completed_at: iso(row.completed_at),
      }));
    },
    async assure_visit(tx) {
      return db(tx)
        .selectFrom('assure.monitoring_visit')
        .select((eb) => [
          'id',
          'organisation_id',
          'application_id',
          eb.cast<string>('visited_on', 'text').as('visited_on'),
          'visit_type',
          'planned',
        ])
        .orderBy('assure.monitoring_visit.visited_on')
        .orderBy('id')
        .execute();
    },
    async assure_rating(tx) {
      const rows = await db(tx)
        .selectFrom('assure.organisation_rating')
        .select((eb) => [
          'id',
          'organisation_id',
          'rating',
          'created_at',
          eb.fn
            .agg<string>('row_number')
            .over((over) =>
              over
                .partitionBy('organisation_id')
                .orderBy('created_at', 'desc')
                .orderBy('id', 'desc'),
            )
            .as('place'),
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        organisation_id: row.organisation_id,
        rating: row.rating,
        rated_at: row.created_at.toISOString(),
        latest: Number(row.place) === 1,
      }));
    },
    async assure_income(tx) {
      const rows = await db(tx)
        .selectFrom('assure.organisation_income')
        .select((eb) => [
          'id',
          'organisation_id',
          eb.cast<string>('year_end', 'text').as('year_end'),
          'income_minor',
          'currency',
          'source',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(({ created_at, ...row }) => ({
        ...row,
        income_minor: Number(row.income_minor),
        entered_at: created_at.toISOString(),
      }));
    },
  },
};
