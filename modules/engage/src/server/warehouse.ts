// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Communications' contribution to the shared warehouse (ADR 0016, #370):
// mailings and what became of each email, stories, and events with how each
// person asked replied, read in the caller's transaction. Who a mailing went
// to and who came to an event are not read at all: only that somebody was.
// Subjects, words, a story's title and the consents behind it stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { engageDb, type Tx } from './context.ts';

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

export const engageWarehouse: WarehouseContribution<'engage', Tx> = {
  module: 'engage',
  contractVersion: 1,
  tables: {
    async engage_mailing(tx) {
      const rows = await engageDb(tx)
        .selectFrom('engage.mailing')
        .select([
          'id',
          'name',
          'purpose',
          'audience_kind',
          'state',
          'created_at',
          'queued_at',
          'completed_at',
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map(({ state, ...row }) => ({
        ...row,
        status: state,
        created_at: row.created_at.toISOString(),
        queued_at: iso(row.queued_at),
        completed_at: iso(row.completed_at),
      }));
    },
    async engage_delivery(tx) {
      const rows = await engageDb(tx)
        .selectFrom('engage.delivery')
        .select(['id', 'mailing_id', 'state', 'code', 'attempted_at'])
        .orderBy('mailing_id')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        mailing_id: row.mailing_id,
        status: row.state,
        reason: row.code,
        attempted_at: iso(row.attempted_at),
      }));
    },
    async engage_story(tx) {
      const rows = await engageDb(tx)
        .selectFrom('engage.story')
        .select(['id', 'state', 'created_at', 'published_at', 'withdrawn_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        status: row.state,
        created_at: row.created_at.toISOString(),
        published_at: iso(row.published_at),
        withdrawn_at: iso(row.withdrawn_at),
      }));
    },
    async engage_event(tx) {
      const rows = await engageDb(tx)
        .selectFrom('engage.event')
        .select((eb) => [
          'id',
          'title',
          'kind',
          'programme_id',
          eb.cast<string>('starts_on', 'text').as('starts_on'),
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
          'capacity',
          'cancelled_at',
        ])
        .orderBy('engage.event.starts_on')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({ ...row, cancelled_at: iso(row.cancelled_at) }));
    },
    async engage_event_attendee(tx) {
      return engageDb(tx)
        .selectFrom('engage.event_attendee as a')
        .innerJoin('engage.event as e', 'e.id', 'a.event_id')
        .select((eb) => [
          'a.id',
          'a.event_id',
          eb.cast<string>('e.starts_on', 'text').as('starts_on'),
          'a.organisation_id',
          'a.status',
          'a.source',
        ])
        .orderBy('e.starts_on')
        .orderBy('a.id')
        .execute();
    },
  },
};
