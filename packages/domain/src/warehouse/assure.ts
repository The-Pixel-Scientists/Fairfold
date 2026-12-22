// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Due Diligence's own warehouse tables (ADR 0016, #370): what each register
// lookup found, each sanctions screening and how its possible matches were
// decided, checklists and their progress, visits, risk ratings and the
// income an organisation was rated on. So Reporting can say how many checks
// were done, how long matches waited and which grants still lack a checklist.
//
// Only ids, codes, amounts, counts and dates go, each internal in the
// classification map. No officer, attendee or screened name goes, nor the
// sanctions entry a name was compared with, a checklist's answers, a visit's
// findings, any file or who did the check. A screening of a person says
// `person` and carries no id; its matches carry none either.

import { column, nullable, type WarehouseTable } from './model.ts';

export const assureTables = {
  assure_register_check: {
    module: 'assure',
    rows: "Every lookup of an organisation in a public register, each kept as it was that day, without the register's name or address for it.",
    key: 'id',
    columns: {
      id: column('uuid', 'assure.lookup_snapshot.id'),
      organisation_id: column('uuid', 'assure.lookup_snapshot.organisation_id'),
      // Such as charity_commission or companies_house.
      registry: column('text', 'assure.lookup_snapshot.registry'),
      // found or not_found; every column below but the last two is null when not found.
      outcome: column('text', 'assure.lookup_snapshot.outcome'),
      registry_status: nullable('text', 'assure.lookup_snapshot.registry_status'),
      accounts_period_end: nullable('date', 'assure.lookup_snapshot.accounts_period_end'),
      income_minor: nullable('bigint', 'assure.lookup_snapshot.income_minor'),
      income_currency: nullable('text', 'assure.lookup_snapshot.income_currency'),
      expenditure_minor: nullable('bigint', 'assure.lookup_snapshot.expenditure_minor'),
      expenditure_currency: nullable('text', 'assure.lookup_snapshot.expenditure_currency'),
      accounts_overdue: nullable('boolean', 'assure.lookup_snapshot.accounts_overdue'),
      fetched_at: column('timestamptz', 'assure.lookup_snapshot.fetched_at'),
      // Whether it is the newest lookup of this organisation in this register.
      latest: column('boolean', 'assure.lookup_snapshot.fetched_at'),
    },
  },
  assure_screening: {
    module: 'assure',
    rows: 'Every sanctions screening; one of a person is counted, not identified.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.screening_run.id'),
      // organisation or person.
      party_kind: column('text', 'party.party.kind'),
      // Null for a person.
      organisation_id: nullable('uuid', 'assure.screening_run.party_id', 'party.party.kind'),
      // on_demand, submission or list_update.
      trigger: column('text', 'assure.screening_run.trigger'),
      // queued, completed, stale_list, no_list or failed.
      status: column('text', 'assure.screening_run.status'),
      names_screened: column('integer', 'assure.screening_run.names_screened'),
      matches_raised: column('integer', 'assure.screening_run.matches_raised'),
      created_at: column('timestamptz', 'assure.screening_run.created_at'),
      completed_at: nullable('timestamptz', 'assure.screening_run.completed_at'),
    },
  },
  assure_screening_match: {
    module: 'assure',
    rows: 'Every possible sanctions match with the newest decision on it, without either name or whose it was.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.screening_match.id'),
      screening_id: column('uuid', 'assure.screening_match.run_id'),
      raised_at: column('timestamptz', 'assure.screening_match.created_at'),
      // not_a_match, needs_information or confirmed; null while nobody has decided.
      outcome: nullable('text', 'assure.match_decision.outcome'),
      reason: nullable('text', 'assure.match_decision.reason_code'),
      decided_at: nullable('timestamptz', 'assure.match_decision.decided_at'),
    },
  },
  assure_checklist: {
    module: 'assure',
    rows: 'Every due diligence checklist, archived ones included, without its questions.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.checklist.id'),
      name: column('text', 'assure.checklist.name'),
      // Null for one that every programme uses.
      programme_id: nullable('uuid', 'assure.checklist.programme_id'),
      archived_at: nullable('timestamptz', 'assure.checklist.archived_at'),
      created_at: column('timestamptz', 'assure.checklist.created_at'),
    },
  },
  assure_checklist_response: {
    module: 'assure',
    rows: 'Every checklist started for an application, without its answers or files.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.checklist_response.id'),
      checklist_id: column('uuid', 'assure.checklist_response.checklist_id'),
      application_id: column('uuid', 'assure.checklist_response.application_id'),
      started_at: column('timestamptz', 'assure.checklist_response.created_at'),
      // Null while it is unfinished.
      completed_at: nullable('timestamptz', 'assure.checklist_response.completed_at'),
    },
  },
  assure_visit: {
    module: 'assure',
    rows: 'Every monitoring visit, planned ones included, without its findings, follow-up, evidence or who attended.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.monitoring_visit.id'),
      organisation_id: column('uuid', 'assure.monitoring_visit.organisation_id'),
      application_id: nullable('uuid', 'assure.monitoring_visit.application_id'),
      visited_on: column('date', 'assure.monitoring_visit.visited_on'),
      // in_person, video_call or phone_call.
      visit_type: column('text', 'assure.monitoring_visit.visit_type'),
      planned: column('boolean', 'assure.monitoring_visit.planned'),
    },
  },
  assure_rating: {
    module: 'assure',
    rows: 'Every risk rating staff gave an organisation, replaced ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.organisation_rating.id'),
      organisation_id: column('uuid', 'assure.organisation_rating.organisation_id'),
      // low, medium or high.
      rating: column('text', 'assure.organisation_rating.rating'),
      rated_at: column('timestamptz', 'assure.organisation_rating.created_at'),
      // Whether it is the organisation's rating now.
      latest: column('boolean', 'assure.organisation_rating.created_at'),
    },
  },
  assure_income: {
    module: 'assure',
    rows: 'Every income figure staff entered for an organisation, by the year it is for.',
    key: 'id',
    columns: {
      id: column('uuid', 'assure.organisation_income.id'),
      organisation_id: column('uuid', 'assure.organisation_income.organisation_id'),
      year_end: column('date', 'assure.organisation_income.year_end'),
      income_minor: column('bigint', 'assure.organisation_income.income_minor'),
      currency: column('text', 'assure.organisation_income.currency'),
      // annual_accounts, management_accounts or applicant_stated.
      source: column('text', 'assure.organisation_income.source'),
      entered_at: column('timestamptz', 'assure.organisation_income.created_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
