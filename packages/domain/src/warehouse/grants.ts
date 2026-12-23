// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The grants module's own warehouse tables (ADR 0016), kept apart from the
// shared ones so they can be dropped together. A draft is the applicant's
// own unsubmitted work: like the console (S06-04), the warehouse never sees
// it, and a draft is never withdrawn, so every row was submitted. An
// application shows its decision only once released; scores come only from
// submitted reviews, without the reviewer's comment. A budget shows what the
// applicant planned; what was contracted and spent, and the instalments of
// the award, show only once the award is released, as do its agreement,
// conditions, variations and closeout, without the terms, a variation's
// reason or a closeout's note.

import { column, nullable, type WarehouseTable } from './model.ts';

/** A released decision: the outcome and release time decide whether anything shows. */
const released = ['grants.decision.outcome', 'grants.decision.released_at'] as const;

export const grantsTables = {
  grants_round: {
    module: 'grants',
    rows: 'Every round.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.round.id'),
      programme_id: column('uuid', 'grants.round.programme_id'),
      title: column('text', 'grants.round.title'),
      opens_at: column('timestamptz', 'grants.round.opens_at'),
      closes_at: column('timestamptz', 'grants.round.closes_at'),
      budget_minor: column('bigint', 'grants.round.budget_minor'),
      award_min_minor: column('bigint', 'grants.round.award_min_minor'),
      award_max_minor: column('bigint', 'grants.round.award_max_minor'),
      currency: column('text', 'grants.round.currency'),
      created_at: column('timestamptz', 'grants.round.created_at'),
    },
  },
  grants_application: {
    module: 'grants',
    rows: 'Every submitted or withdrawn application, without its answers; drafts are left out.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.application.id'),
      round_id: column('uuid', 'grants.application.round_id'),
      // Null for an individual's application (#209), whose applicant is the person.
      organisation_id: nullable('uuid', 'grants.application.organisation_id'),
      applicant_person_id: column('uuid', 'grants.application.applicant_person_id'),
      applicant_kind: column('text', 'grants.application.applicant_kind'),
      host_organisation_id: nullable('uuid', 'grants.application.host_organisation_id'),
      status: column('text', 'grants.application.status'),
      submitted_at: column('timestamptz', 'grants.application.submitted_at'),
      submitted_late: column('boolean', 'grants.application.submitted_late'),
      withdrawn_at: nullable('timestamptz', 'grants.application.withdrawn_at'),
      // The decision's outcome once released; null before.
      outcome: nullable('text', ...released),
      // The commitment of a released award; null otherwise.
      commitment_id: nullable('uuid', 'grants.decision.id', ...released),
      created_at: column('timestamptz', 'grants.application.created_at'),
    },
  },
  grants_score: {
    module: 'grants',
    rows: "Each criterion's score in a submitted review, without the reviewer's comment.",
    key: 'id',
    columns: {
      id: column('uuid', 'grants.score.id'),
      application_id: column('uuid', 'grants.assignment.application_id'),
      round_id: column('uuid', 'grants.assignment.round_id'),
      stage_id: column('uuid', 'grants.score.stage_id'),
      assignment_id: column('uuid', 'grants.score.assignment_id'),
      criterion_id: column('uuid', 'grants.score.criterion_id'),
      criterion: column('text', 'grants.rubric_criterion.label'),
      weight: column('integer', 'grants.rubric_criterion.weight'),
      score: column('integer', 'grants.score.score'),
      submitted_at: column('timestamptz', 'grants.assignment.submitted_at'),
    },
  },
  grants_application_country: {
    module: 'grants',
    rows: 'Each country recorded on a submitted application: where its work happens, or whose people benefit.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.application_country.id'),
      application_id: column('uuid', 'grants.application_country.application_id'),
      // work or benefit.
      role: column('text', 'grants.application_country.role'),
      // ISO 3166-1 alpha-2.
      country_code: column('text', 'grants.application_country.country_code'),
      position: column('integer', 'grants.application_country.position'),
    },
  },
  grants_application_field: {
    module: 'grants',
    rows: "Each answer to one of the funder's own fields on a submitted application's grant, other than those marked personal: one row for each choice held in a list or yes-or-no field, and one row for a field of any other type.",
    key: 'id',
    columns: {
      // The application's id, the field's key and, for a choice, the choice's key:
      // `<id>:<field>:<choice>`, or `<id>:<field>` for a field of any other type.
      id: column(
        'text',
        'grants.application.custom',
        'grants.application.id',
        'app.tenant.custom_fields',
      ),
      application_id: column('uuid', 'grants.application.id'),
      // The field's key and its name as the funder gives it now.
      field: column('text', 'app.tenant.custom_fields'),
      field_label: column('text', 'app.tenant.custom_fields'),
      // The field's type, such as `choice`, `text`, `number`, `money` or `date`.
      field_type: column('text', 'app.tenant.custom_fields'),
      // The choice's key (`yes` or `no` for a yes-or-no field) and its words
      // now; for any other field, its value as text and in words.
      value: column('text', 'grants.application.custom'),
      value_label: column('text', 'grants.application.custom', 'app.tenant.custom_fields'),
      // A number field's value; a money field's in minor units of the
      // funder's base currency; a date field's.
      value_number: nullable('numeric', 'grants.application.custom'),
      value_minor: nullable('bigint', 'grants.application.custom'),
      currency: nullable('text', 'app.tenant.base_currency'),
      value_date: nullable('date', 'grants.application.custom'),
    },
  },
  grants_budget_line: {
    module: 'grants',
    rows: "Each line of a submitted application's project budget: a category of spending in a year, or one quarter of it.",
    key: 'id',
    columns: {
      id: column('uuid', 'grants.budget_line.id'),
      application_id: column('uuid', 'grants.budget_line.application_id'),
      category: column('text', 'grants.budget_line.category'),
      year: column('integer', 'grants.budget_line.year'),
      // Null when the line covers the whole year.
      quarter: nullable('integer', 'grants.budget_line.quarter'),
      planned_minor: column('bigint', 'grants.budget_line.planned_minor'),
      // What the award contracted, and what the grantee spent; null before
      // the award is released, and until staff record them.
      contracted_minor: nullable('bigint', 'grants.budget_line.contracted_minor', ...released),
      actual_minor: nullable('bigint', 'grants.budget_line.actual_minor', ...released),
      position: column('integer', 'grants.budget_line.position'),
    },
  },
  grants_payment: {
    module: 'grants',
    rows: "Each instalment in a released award's payment schedule. Nothing from a schedule before the award's release.",
    key: 'id',
    columns: {
      id: column('uuid', 'grants.payment.id', ...released),
      application_id: column('uuid', 'grants.payment.application_id'),
      // The released award it pays, as in `commitment`.
      commitment_id: column('uuid', 'grants.decision.id', ...released),
      due_on: column('date', 'grants.payment.due_on'),
      amount_minor: column('bigint', 'grants.payment.amount_minor'),
      // The award's currency, which is its round's, as in `commitment`.
      currency: column('text', 'grants.round.currency'),
      // liability, or contingent on the condition.
      basis: column('text', 'grants.payment.basis'),
      // What a contingent instalment depends on; null for a liability.
      condition: nullable('text', 'grants.payment.condition'),
      // The day staff recorded it as paid; null until then, and for an
      // instalment sent to Payments, which holds the day the bank paid.
      paid_on: nullable('date', 'grants.payment.paid_on'),
      // When it was sent to Payments; null if it was not.
      sent_at: nullable('timestamptz', 'grants.payment.requested_at'),
      // The day it was paid, whichever way: the day staff recorded on the
      // grant, or the day the bank paid it through Payments. Null until then.
      // Money paid over time is reported on this column.
      settled_on: nullable('date', 'grants.payment.paid_on', 'finance.payment_request.paid_on'),
      position: column('integer', 'grants.payment.position'),
    },
  },
  grants_agreement: {
    module: 'grants',
    rows: "Each released award's agreement once offered to the grantee. Never the terms.",
    key: 'id',
    columns: {
      id: column('uuid', 'grants.agreement.id', ...released),
      application_id: column('uuid', 'grants.agreement.application_id'),
      // offered or accepted; a draft never shows.
      state: column('text', 'grants.agreement.state'),
      offered_at: column('timestamptz', 'grants.agreement.offered_at'),
      accepted_at: nullable('timestamptz', 'grants.agreement.accepted_at'),
    },
  },
  grants_award_condition: {
    module: 'grants',
    rows: 'Each condition on a released award: what must happen before money moves.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.award_condition.id', ...released),
      application_id: column('uuid', 'grants.award_condition.application_id'),
      title: column('text', 'grants.award_condition.title'),
      // The instalment it holds back; null for every instalment.
      payment_id: nullable('uuid', 'grants.award_condition.payment_id'),
      // open, met or waived.
      state: column('text', 'grants.award_condition.state'),
      decided_at: nullable('timestamptz', 'grants.award_condition.decided_at'),
      position: column('integer', 'grants.award_condition.position'),
    },
  },
  grants_variation: {
    module: 'grants',
    rows: 'Each variation asked for on a released award, with the award before and after. Never the reason.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.variation.id', ...released),
      application_id: column('uuid', 'grants.variation.application_id'),
      award_before_minor: column('bigint', 'grants.variation.award_before_minor'),
      award_after_minor: column('bigint', 'grants.variation.award_after_minor'),
      // requested, applied or cancelled.
      status: column('text', 'grants.variation.status'),
      created_at: column('timestamptz', 'grants.variation.created_at'),
      settled_at: nullable('timestamptz', 'grants.variation.settled_at'),
    },
  },
  grants_closeout: {
    module: 'grants',
    rows: 'Each closed award: what it ended at, what was paid, released and reported unspent. Never the note.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.closeout.id', ...released),
      application_id: column('uuid', 'grants.closeout.application_id'),
      award_minor: column('bigint', 'grants.closeout.award_minor'),
      paid_minor: column('bigint', 'grants.closeout.paid_minor'),
      released_minor: column('bigint', 'grants.closeout.released_minor'),
      underspend_minor: column('bigint', 'grants.closeout.underspend_minor'),
      closed_at: column('timestamptz', 'grants.closeout.closed_at'),
    },
  },
  grants_fellowship: {
    module: 'grants',
    rows: "Each released award's fellowship: its host, dates, hours and cohort. Never its title, reviews or the reason for a change.",
    key: 'id',
    columns: {
      id: column('uuid', 'grants.fellowship.id', ...released),
      application_id: column('uuid', 'grants.fellowship.application_id'),
      host_organisation_id: nullable('uuid', 'grants.fellowship.host_organisation_id'),
      starts_on: column('date', 'grants.fellowship.starts_on'),
      // Where it was first planned to end; `ends_on` is where it ends now.
      first_ends_on: column('date', 'grants.fellowship.first_ends_on'),
      ends_on: column('date', 'grants.fellowship.ends_on'),
      time_percent: column('integer', 'grants.fellowship.time_percent'),
      cohort: column('text', 'grants.fellowship.cohort'),
    },
  },
  grants_vote: {
    module: 'grants',
    rows: 'Each community vote whose results are published: when it ran, how many could vote and how many did. Never a voter or a ballot.',
    key: 'id',
    columns: {
      id: column('uuid', 'grants.vote.id', 'grants.vote.status'),
      round_id: column('uuid', 'grants.vote.round_id'),
      kind: column('text', 'grants.vote.kind'),
      opens_at: column('timestamptz', 'grants.vote.opens_at'),
      closes_at: column('timestamptz', 'grants.vote.closes_at'),
      // From the last count, which outlasts the register.
      voters: column('integer', 'grants.vote_count.voters'),
      ballots: column('integer', 'grants.vote_count.ballots'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
