// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The volunteers module's contribution to the shared warehouse (ADR 0016,
// ADR 0076): roles, volunteers, their parts in roles, shifts, places, hours
// and claims, read in the caller's transaction. Nothing anyone wrote about a
// volunteer goes, nor anything about checks, references or training.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { iso, volunteersDb, type Tx } from './context.ts';

export const volunteersWarehouse: WarehouseContribution<'volunteers', Tx> = {
  module: 'volunteers',
  contractVersion: 2,
  tables: {
    async volunteer_role(tx) {
      const rows = await volunteersDb(tx)
        .selectFrom('volunteers.role')
        .select((eb) => [
          'id',
          'title',
          'status',
          'places',
          eb.cast<string | null>('closes_on', 'text').as('closes_on'),
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, created_at: iso(row.created_at) }));
    },
    async volunteer(tx) {
      return volunteersDb(tx)
        .selectFrom('volunteers.volunteer')
        .select((eb) => [
          'id',
          'person_id',
          eb.cast<string>('since_on', 'text').as('since_on'),
          eb.cast<string | null>('left_on', 'text').as('left_on'),
        ])
        .orderBy('id')
        .execute();
    },
    async volunteer_involvement(tx) {
      const rows = await volunteersDb(tx)
        .selectFrom('volunteers.involvement as i')
        .innerJoin('volunteers.stage as s', 's.id', 'i.stage_id')
        .select((eb) => [
          'i.id',
          'i.volunteer_id',
          'i.role_id',
          's.name as stage',
          's.kind as stage_kind',
          'i.source',
          eb.cast<string | null>('i.started_on', 'text').as('started_on'),
          eb.cast<string | null>('i.ended_on', 'text').as('ended_on'),
          'i.created_at',
        ])
        .orderBy('i.id')
        .execute();
      return rows.map((row) => ({ ...row, created_at: iso(row.created_at) }));
    },
    async volunteer_shift(tx) {
      const rows = await volunteersDb(tx)
        .selectFrom('volunteers.shift')
        .select(['id', 'role_id', 'starts_at', 'ends_at', 'places', 'status'])
        .orderBy('starts_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        starts_at: iso(row.starts_at),
        ends_at: iso(row.ends_at),
      }));
    },
    async volunteer_booking(tx) {
      return volunteersDb(tx)
        .selectFrom('volunteers.booking')
        .select(['id', 'shift_id', 'volunteer_id', 'status'])
        .orderBy('id')
        .execute();
    },
    async volunteer_hours(tx) {
      return volunteersDb(tx)
        .selectFrom('volunteers.hours')
        .select((eb) => [
          'id',
          'volunteer_id',
          'role_id',
          eb.cast<string>('worked_on', 'text').as('worked_on'),
          'minutes',
          'status',
        ])
        .orderBy('id')
        .execute();
    },
    async volunteer_expense(tx) {
      const rows = await volunteersDb(tx)
        .selectFrom('volunteers.expense_claim')
        .select((eb) => [
          'id',
          'volunteer_id',
          'status',
          'currency',
          'total_minor',
          eb.cast<string | null>('paid_on', 'text').as('paid_on'),
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        total_minor: Number(row.total_minor),
        created_at: iso(row.created_at),
      }));
    },
  },
};
