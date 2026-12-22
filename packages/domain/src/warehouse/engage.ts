// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Communications' own warehouse tables (ADR 0016, #370): mailings and what
// became of each email in them, stories, and events with who was asked and
// who came, as counts. So Reporting can say how many people a mailing
// reached, why some were skipped and how well events were attended.
//
// Only ids, codes, counts, dates and the tenant's own names for its mailings
// and events go, each internal in the classification map. No person goes,
// even by id: which mailings someone was sent and which events they came to
// is about them. Nor does a mailing's subject or words, which list or
// segment it went to, a story's title or words (they are about somebody),
// anyone's consent to a story, or an event's place and description.

import { column, nullable, type WarehouseTable } from './model.ts';

export const engageTables = {
  engage_mailing: {
    module: 'engage',
    rows: 'Every mailing, drafts included, without its subject or words.',
    key: 'id',
    columns: {
      id: column('uuid', 'engage.mailing.id'),
      name: column('text', 'engage.mailing.name'),
      // The organisation's own consent purpose, by its code; null until it is chosen.
      purpose: nullable('text', 'engage.mailing.purpose'),
      // everyone, list or segment; null until it is chosen.
      audience_kind: nullable('text', 'engage.mailing.audience_kind'),
      // draft, queued, sending, sent or cancelled.
      status: column('text', 'engage.mailing.state'),
      created_at: column('timestamptz', 'engage.mailing.created_at'),
      queued_at: nullable('timestamptz', 'engage.mailing.queued_at'),
      completed_at: nullable('timestamptz', 'engage.mailing.completed_at'),
    },
  },
  engage_delivery: {
    module: 'engage',
    rows: 'Each email of a mailing and what became of it, without who it was for.',
    key: 'id',
    columns: {
      id: column('uuid', 'engage.delivery.id'),
      mailing_id: column('uuid', 'engage.delivery.mailing_id'),
      // pending, sent, skipped or failed.
      status: column('text', 'engage.delivery.state'),
      // Why it was skipped or failed; null for the rest.
      reason: nullable('text', 'engage.delivery.code'),
      attempted_at: nullable('timestamptz', 'engage.delivery.attempted_at'),
    },
  },
  engage_story: {
    module: 'engage',
    rows: 'Every story, drafts included, without its title, words or whom it is about.',
    key: 'id',
    columns: {
      id: column('uuid', 'engage.story.id'),
      // draft, published or withdrawn.
      status: column('text', 'engage.story.state'),
      created_at: column('timestamptz', 'engage.story.created_at'),
      published_at: nullable('timestamptz', 'engage.story.published_at'),
      withdrawn_at: nullable('timestamptz', 'engage.story.withdrawn_at'),
    },
  },
  engage_event: {
    module: 'engage',
    rows: 'Every event, cancelled ones included, without its place or description.',
    key: 'id',
    columns: {
      id: column('uuid', 'engage.event.id'),
      title: column('text', 'engage.event.title'),
      // The organisation's own kind of event, by its code.
      kind: column('text', 'engage.event.kind'),
      programme_id: nullable('uuid', 'engage.event.programme_id'),
      starts_on: column('date', 'engage.event.starts_on'),
      ends_on: nullable('date', 'engage.event.ends_on'),
      capacity: nullable('integer', 'engage.event.capacity'),
      cancelled_at: nullable('timestamptz', 'engage.event.cancelled_at'),
    },
  },
  engage_event_attendee: {
    module: 'engage',
    rows: "Each person asked to or at an event, by status, with the event's day and the organisation they came for, without who they are.",
    key: 'id',
    columns: {
      id: column('uuid', 'engage.event_attendee.id'),
      event_id: column('uuid', 'engage.event_attendee.event_id'),
      starts_on: column('date', 'engage.event.starts_on'),
      // Null for someone who came for themselves.
      organisation_id: nullable('uuid', 'engage.event_attendee.organisation_id'),
      // invited, registered, attended, spoke or did_not_attend.
      status: column('text', 'engage.event_attendee.status'),
      // staff or registration_form.
      source: column('text', 'engage.event_attendee.source'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
