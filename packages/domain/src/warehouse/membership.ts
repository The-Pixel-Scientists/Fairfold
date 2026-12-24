// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Membership module's own warehouse tables (ADR 0016, ADR 0078): its
// grades, who belongs, their applications and terms, what they were asked
// for and paid, places at events, development logged and reviews. So
// Reporting can say how many belong and stay, what subscriptions bring in,
// and how many members keep their development up.
//
// Only ids, codes, amounts, dates and the organisation's own words for its
// grades, reasons and kinds go, each internal in the classification map.
// What people wrote stays behind: no application's message or answers, no
// plan or activity's words, no payment's reference and no directory entry.
// A member is their party id, which joins to `person` or `organisation`, and
// no name goes.

import { column, nullable, type WarehouseTable } from './model.ts';

export const membershipTables = {
  member_grade: {
    module: 'membership',
    rows: 'Every grade of membership, those no longer in use included.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.grade.id'),
      name: column('text', 'membership.grade.name'),
      // person, organisation or either.
      who: column('text', 'membership.grade.who'),
      // How long a term is. Null is for life.
      months: nullable('integer', 'membership.grade.months'),
      price_minor: column('bigint', 'membership.grade.price_minor'),
      development_target: nullable('numeric', 'membership.grade.development_target'),
      archived_at: nullable('timestamptz', 'membership.grade.archived_at'),
    },
  },
  member: {
    module: 'membership',
    rows: 'Everyone who has applied or belonged, people and organisations.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.member.id'),
      person_id: nullable('uuid', 'membership.member.person_id'),
      organisation_id: nullable('uuid', 'membership.member.organisation_id'),
      // applying, member, lapsed, left or refused.
      status: column('text', 'membership.member.status'),
      grade_id: column('uuid', 'membership.member.grade_id'),
      joined_on: nullable('date', 'membership.member.joined_on'),
      ended_on: nullable('date', 'membership.member.ended_on'),
      // The organisation's own word for why they left.
      leaving_reason: nullable('text', 'membership.list_item.name'),
      created_at: column('timestamptz', 'membership.member.created_at'),
    },
  },
  member_application: {
    module: 'membership',
    rows: 'Every application to join or to change grade, without its message, its answers or what was said back.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.application.id'),
      member_id: column('uuid', 'membership.application.member_id'),
      // join or change.
      kind: column('text', 'membership.application.kind'),
      grade_id: column('uuid', 'membership.application.grade_id'),
      // portal or staff.
      source: column('text', 'membership.application.source'),
      // waiting, asked, accepted, refused or withdrawn.
      status: column('text', 'membership.application.status'),
      created_at: column('timestamptz', 'membership.application.created_at'),
      decided_at: nullable('timestamptz', 'membership.application.decided_at'),
    },
  },
  member_term: {
    module: 'membership',
    rows: 'Every term of membership, with the grade it was in.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.term.id'),
      member_id: column('uuid', 'membership.term.member_id'),
      grade_id: column('uuid', 'membership.term.grade_id'),
      starts_on: column('date', 'membership.term.starts_on'),
      // Null is for life.
      ends_on: nullable('date', 'membership.term.ends_on'),
    },
  },
  member_charge: {
    module: 'membership',
    rows: 'Every amount a member was asked for, cancelled ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.charge.id'),
      member_id: column('uuid', 'membership.charge.member_id'),
      // subscription, joining, event or other.
      kind: column('text', 'membership.charge.kind'),
      amount_minor: column('bigint', 'membership.charge.amount_minor'),
      currency: column('text', 'membership.charge.currency'),
      due_on: column('date', 'membership.charge.due_on'),
      // open, paid, written_off or cancelled.
      status: column('text', 'membership.charge.status'),
      settled_on: nullable('date', 'membership.charge.settled_on'),
      grade_id: nullable('uuid', 'membership.charge.grade_id'),
    },
  },
  member_payment: {
    module: 'membership',
    rows: 'Every payment recorded towards an amount, with refunds and corrections below nought, and without its reference.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.payment.id'),
      charge_id: column('uuid', 'membership.payment.charge_id'),
      // payment, refund or correction.
      kind: column('text', 'membership.payment.kind'),
      amount_minor: column('bigint', 'membership.payment.amount_minor'),
      paid_on: column('date', 'membership.payment.paid_on'),
    },
  },
  member_booking: {
    module: 'membership',
    rows: 'Every place a member took at an event, those given up included.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.booking.id'),
      event_id: column('uuid', 'membership.booking.event_id'),
      member_id: column('uuid', 'membership.booking.member_id'),
      // booked or cancelled.
      status: column('text', 'membership.booking.status'),
      created_at: column('timestamptz', 'membership.booking.created_at'),
    },
  },
  member_activity: {
    module: 'membership',
    rows: 'Every professional development activity a member logged, without its title or what they learned.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.activity.id'),
      member_id: column('uuid', 'membership.activity.member_id'),
      done_on: column('date', 'membership.activity.done_on'),
      kind: column('text', 'membership.list_item.name'),
      amount: column('numeric', 'membership.activity.amount'),
    },
  },
  member_review: {
    module: 'membership',
    rows: 'Every member picked for a review of professional development, with how it was decided and not what was said.',
    key: 'id',
    columns: {
      id: column('uuid', 'membership.review_member.id'),
      review_id: column('uuid', 'membership.review_member.review_id'),
      member_id: column('uuid', 'membership.review_member.member_id'),
      year_starts_on: column('date', 'membership.review.starts_on'),
      // asked, sent, returned, met, not_met or excused.
      status: column('text', 'membership.review_member.status'),
      decided_at: nullable('timestamptz', 'membership.review_member.decided_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
