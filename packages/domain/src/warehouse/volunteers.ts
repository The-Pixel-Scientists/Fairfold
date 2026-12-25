// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Volunteers module's own warehouse tables (ADR 0016, ADR 0076): its
// roles, who volunteers, their parts in roles, shifts, places, hours and
// expense claims. So Reporting can say how much time people gave and where,
// how many stayed, how many shifts went unfilled and what expenses came to,
// as a charity's annual report asks.
//
// Only ids, codes, counts, amounts, dates and the organisation's own words
// for its roles and stages go, each internal in the classification map. What
// people wrote stays behind, and so does everything about checks, references
// and training: whether a named person's check has lapsed belongs on the
// tool's own page and nowhere wider. A person is their party id, which joins
// to `person`, and no name goes.

import { column, nullable, type WarehouseTable } from './model.ts';

export const volunteersTables = {
  volunteer_role: {
    module: 'volunteers',
    rows: 'Every volunteering role, drafts and closed ones included, without its description.',
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.role.id'),
      title: column('text', 'volunteers.role.title'),
      // draft, open or closed.
      status: column('text', 'volunteers.role.status'),
      places: nullable('integer', 'volunteers.role.places'),
      closes_on: nullable('date', 'volunteers.role.closes_on'),
      created_at: column('timestamptz', 'volunteers.role.created_at'),
    },
  },
  volunteer: {
    module: 'volunteers',
    rows: 'Everyone who volunteers, has applied to or has left, once each.',
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.volunteer.id'),
      // Null once their record has been cleared, when their time was up.
      person_id: nullable('uuid', 'volunteers.volunteer.person_id'),
      since_on: column('date', 'volunteers.volunteer.since_on'),
      left_on: nullable('date', 'volunteers.volunteer.left_on'),
    },
  },
  volunteer_involvement: {
    module: 'volunteers',
    rows: "Each person's part in each role, from applying to the end, with the stage it is at.",
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.involvement.id'),
      volunteer_id: column('uuid', 'volunteers.involvement.volunteer_id'),
      role_id: column('uuid', 'volunteers.involvement.role_id'),
      // The organisation's own word for the stage, such as Induction.
      stage: column('text', 'volunteers.stage.name'),
      // applying, active, paused or ended.
      stage_kind: column('text', 'volunteers.stage.kind'),
      // portal or staff.
      source: column('text', 'volunteers.involvement.source'),
      started_on: nullable('date', 'volunteers.involvement.started_on'),
      ended_on: nullable('date', 'volunteers.involvement.ended_on'),
      created_at: column('timestamptz', 'volunteers.involvement.created_at'),
    },
  },
  volunteer_shift: {
    module: 'volunteers',
    rows: 'Every shift, cancelled ones included, without its place or note.',
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.shift.id'),
      role_id: column('uuid', 'volunteers.shift.role_id'),
      starts_at: column('timestamptz', 'volunteers.shift.starts_at'),
      ends_at: column('timestamptz', 'volunteers.shift.ends_at'),
      places: column('integer', 'volunteers.shift.places'),
      // planned or cancelled.
      status: column('text', 'volunteers.shift.status'),
    },
  },
  volunteer_booking: {
    module: 'volunteers',
    rows: "Each volunteer's place on a shift, given up ones included.",
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.booking.id'),
      shift_id: column('uuid', 'volunteers.booking.shift_id'),
      volunteer_id: column('uuid', 'volunteers.booking.volunteer_id'),
      // booked, cancelled, attended or missed.
      status: column('text', 'volunteers.booking.status'),
    },
  },
  volunteer_hours: {
    module: 'volunteers',
    rows: 'Each entry of time given, confirmed or not, without its note.',
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.hours.id'),
      volunteer_id: column('uuid', 'volunteers.hours.volunteer_id'),
      role_id: column('uuid', 'volunteers.hours.role_id'),
      worked_on: column('date', 'volunteers.hours.worked_on'),
      minutes: column('integer', 'volunteers.hours.minutes'),
      // logged, confirmed or returned.
      status: column('text', 'volunteers.hours.status'),
    },
  },
  volunteer_expense: {
    module: 'volunteers',
    rows: 'Each expense claim with what it came to, without its lines or notes.',
    key: 'id',
    columns: {
      id: column('uuid', 'volunteers.expense_claim.id'),
      volunteer_id: column('uuid', 'volunteers.expense_claim.volunteer_id'),
      // claimed, returned, asked, approved, refused, paid or withdrawn.
      status: column('text', 'volunteers.expense_claim.status'),
      currency: column('text', 'volunteers.expense_claim.currency'),
      total_minor: column('bigint', 'volunteers.expense_claim.total_minor'),
      paid_on: nullable('date', 'volunteers.expense_claim.paid_on'),
      created_at: column('timestamptz', 'volunteers.expense_claim.created_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
