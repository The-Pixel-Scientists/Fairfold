// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Data Protection's contribution to the shared warehouse (ADR 0016, #370):
// rights requests and how each ended, breaches with their newest risk
// assessment, impact assessments, processing activities and processors, read
// in the caller's transaction. Whose request it was is not read at all, and
// no summary, description, reasoning or advice is.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { privacyDb, type Tx } from './context.ts';

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

const amount = (value: string | null): number | null => (value === null ? null : Number(value));

/** How long an organisation has to tell the ICO of a breach once it knows of it. */
const ICO_HOURS = 72;

function toldInTime(aware: Date, told: Date | null): boolean | null {
  return told === null ? null : told.getTime() - aware.getTime() <= ICO_HOURS * 60 * 60 * 1000;
}

export const privacyWarehouse: WarehouseContribution<'privacy', Tx> = {
  module: 'privacy',
  contractVersion: 1,
  tables: {
    async privacy_rights_request(tx) {
      const rows = await privacyDb(tx)
        .selectFrom('privacy.rights_request as r')
        // A request closes once (index request_clock_event_once).
        .leftJoin('privacy.request_clock_event as e', (join) =>
          join.onRef('e.request_id', '=', 'r.id').on('e.kind', '=', 'closed'),
        )
        .select((eb) => [
          'r.id',
          'r.kind',
          'r.channel',
          'r.identity_check',
          'r.clock_state as status',
          eb.cast<string>('r.received_on', 'text').as('received_on'),
          eb.cast<string | null>('r.due_on', 'text').as('due_on'),
          eb.cast<string | null>('e.occurred_on', 'text').as('closed_on'),
          'e.reason_code as outcome',
        ])
        .orderBy('r.received_at')
        .orderBy('r.id')
        .execute();
      return rows.map((row) => ({
        ...row,
        on_time: row.closed_on === null || row.due_on === null ? null : row.closed_on <= row.due_on,
      }));
    },
    async privacy_breach(tx) {
      const rows = await privacyDb(tx)
        .selectFrom('privacy.breach as b')
        .leftJoinLateral(
          (eb) =>
            eb
              .selectFrom('privacy.breach_assessment as a')
              .select(['a.risk_level', 'a.notify_ico', 'a.notify_subjects'])
              .whereRef('a.breach_id', '=', 'b.id')
              .orderBy('a.created_at', 'desc')
              .orderBy('a.id', 'desc')
              .limit(1)
              .as('newest'),
          (join) => join.onTrue(),
        )
        .select([
          'b.id',
          'b.became_aware_at',
          'b.approx_subjects',
          'b.approx_records',
          'newest.risk_level',
          'newest.notify_ico',
          'newest.notify_subjects',
          'b.ico_notified_at',
          'b.subjects_notified_at',
        ])
        .orderBy('b.became_aware_at')
        .orderBy('b.id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        became_aware_at: row.became_aware_at.toISOString(),
        approx_people: amount(row.approx_subjects),
        approx_records: amount(row.approx_records),
        risk_level: row.risk_level,
        ico_needed: row.notify_ico,
        people_needed: row.notify_subjects,
        ico_told_at: iso(row.ico_notified_at),
        ico_on_time: toldInTime(row.became_aware_at, row.ico_notified_at),
        people_told_at: iso(row.subjects_notified_at),
      }));
    },
    async privacy_dpia(tx) {
      const rows = await privacyDb(tx)
        .selectFrom('privacy.dpia')
        .select((eb) => [
          'id',
          'title',
          'status',
          'created_at',
          'signed_off_at',
          eb.cast<string | null>('review_on', 'text').as('review_on'),
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        created_at: row.created_at.toISOString(),
        signed_off_at: iso(row.signed_off_at),
      }));
    },
    async privacy_activity(tx) {
      const rows = await privacyDb(tx)
        .selectFrom('privacy.processing_activity')
        .select([
          'id',
          'name',
          'legal_basis',
          'special_category_condition',
          'archived_at',
          'created_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        archived_at: iso(row.archived_at),
        created_at: row.created_at.toISOString(),
      }));
    },
    async privacy_processor(tx) {
      const rows = await privacyDb(tx)
        .selectFrom('privacy.processor')
        .select((eb) => [
          'id',
          'name',
          'service',
          'country_code',
          eb.cast<string | null>('contract_signed_on', 'text').as('contract_signed_on'),
          'transfer_safeguard',
          'archived_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, archived_at: iso(row.archived_at) }));
    },
  },
};
