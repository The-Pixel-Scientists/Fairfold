// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The membership module's contribution to the shared warehouse (ADR 0016,
// ADR 0078): grades, members, applications, terms, what was asked for and
// paid, places at events, hours of development and reviews, read in the
// caller's transaction. Nothing anyone wrote goes, nor a payment's reference.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { iso, isoOrNull, membershipDb, type Tx } from './context.ts';

export const membershipWarehouse: WarehouseContribution<'membership', Tx> = {
  module: 'membership',
  contractVersion: 1,
  tables: {
    async member_grade(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.grade')
        .select(['id', 'name', 'who', 'months', 'price_minor', 'development_target', 'archived_at'])
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        price_minor: Number(row.price_minor),
        development_target: row.development_target === null ? null : Number(row.development_target),
        archived_at: isoOrNull(row.archived_at),
      }));
    },
    async member(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.member as m')
        .leftJoin('membership.list_item as r', 'r.id', 'm.leaving_reason_id')
        .select((eb) => [
          'm.id',
          'm.person_id',
          'm.organisation_id',
          'm.status',
          'm.grade_id',
          eb.cast<string | null>('m.joined_on', 'text').as('joined_on'),
          eb.cast<string | null>('m.ended_on', 'text').as('ended_on'),
          'r.name as leaving_reason',
          'm.created_at',
        ])
        .orderBy('m.id')
        .execute();
      return rows.map((row) => ({ ...row, created_at: iso(row.created_at) }));
    },
    async member_application(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.application')
        .select([
          'id',
          'member_id',
          'kind',
          'grade_id',
          'source',
          'status',
          'created_at',
          'decided_at',
        ])
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        created_at: iso(row.created_at),
        decided_at: isoOrNull(row.decided_at),
      }));
    },
    async member_term(tx) {
      return membershipDb(tx)
        .selectFrom('membership.term')
        .select((eb) => [
          'id',
          'member_id',
          'grade_id',
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        ])
        .orderBy('id')
        .execute();
    },
    async member_charge(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.charge')
        .select((eb) => [
          'id',
          'member_id',
          'kind',
          'amount_minor',
          'currency',
          eb.cast<string>('due_on', 'text').as('due_on'),
          'status',
          eb.cast<string | null>('settled_on', 'text').as('settled_on'),
          'grade_id',
        ])
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, amount_minor: Number(row.amount_minor) }));
    },
    async member_payment(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.payment')
        .select((eb) => [
          'id',
          'charge_id',
          'kind',
          'amount_minor',
          eb.cast<string>('paid_on', 'text').as('paid_on'),
        ])
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, amount_minor: Number(row.amount_minor) }));
    },
    async member_booking(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.booking')
        .select(['id', 'event_id', 'member_id', 'status', 'created_at'])
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, created_at: iso(row.created_at) }));
    },
    async member_activity(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.activity as a')
        .innerJoin('membership.list_item as k', 'k.id', 'a.kind_id')
        .select((eb) => [
          'a.id',
          'a.member_id',
          eb.cast<string>('a.done_on', 'text').as('done_on'),
          'k.name as kind',
          'a.amount',
        ])
        .orderBy('a.id')
        .execute();
      return rows.map((row) => ({ ...row, amount: Number(row.amount) }));
    },
    async member_review(tx) {
      const rows = await membershipDb(tx)
        .selectFrom('membership.review_member as rm')
        .innerJoin('membership.review as r', 'r.id', 'rm.review_id')
        .select((eb) => [
          'rm.id',
          'rm.review_id',
          'rm.member_id',
          eb.cast<string>('r.starts_on', 'text').as('year_starts_on'),
          'rm.status',
          'rm.decided_at',
        ])
        .orderBy('rm.id')
        .execute();
      return rows.map((row) => ({ ...row, decided_at: isoOrNull(row.decided_at) }));
    },
  },
};
