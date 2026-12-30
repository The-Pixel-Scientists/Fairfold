// SPDX-License-Identifier: AGPL-3.0-or-later

import { describe, expect, expectTypeOf, it } from 'vitest';

import { moduleIds, moduleReady, switchableModuleIds } from '../platform/modules.ts';
import {
  dataContractChanges,
  dataContractProblems,
  defineDataContract,
  publishDataContract,
  type DataContract,
  type DataContractClasses,
  type PublishedDataContract,
} from './contract.ts';
import { contributionProblems, dataContracts, type DataContractVersion } from './registry.ts';
import type { ClassificationLookup, WarehouseContribution } from './tables.ts';

/** Grants at its first version, where every award was to an organisation. */
const grantsAtFirst = {
  programme: {
    key: 'id',
    columns: {
      id: 'uuid internal grants.programme.id',
      source_module: 'text internal module',
      title: 'text public grants.programme.title',
      summary: 'text public grants.programme.summary',
      status: 'text internal grants.programme.status',
      created_at: 'timestamptz internal grants.programme.created_at',
    },
  },
  commitment: {
    key: 'id',
    columns: {
      id: 'uuid internal grants.decision.id',
      source_module: 'text internal module',
      programme_id: 'uuid internal grants.round.programme_id',
      organisation_id: 'uuid internal grants.application.organisation_id',
      amount_minor: 'bigint internal grants.decision.amount_minor',
      currency: 'text internal grants.decision.currency',
      committed_on: 'date internal grants.decision.released_at,app.tenant.timezone',
    },
  },
  grants_round: {
    key: 'id',
    columns: {
      id: 'uuid internal grants.round.id',
      programme_id: 'uuid internal grants.round.programme_id',
      title: 'text public grants.round.title',
      opens_at: 'timestamptz public grants.round.opens_at',
      closes_at: 'timestamptz public grants.round.closes_at',
      budget_minor: 'bigint internal grants.round.budget_minor',
      award_min_minor: 'bigint public grants.round.award_min_minor',
      award_max_minor: 'bigint public grants.round.award_max_minor',
      currency: 'text public grants.round.currency',
      created_at: 'timestamptz internal grants.round.created_at',
    },
  },
  grants_application: {
    key: 'id',
    columns: {
      id: 'uuid internal grants.application.id',
      round_id: 'uuid internal grants.application.round_id',
      organisation_id: 'uuid? internal grants.application.organisation_id',
      applicant_person_id: 'uuid internal grants.application.applicant_person_id',
      applicant_kind: 'text internal grants.application.applicant_kind',
      host_organisation_id: 'uuid? internal grants.application.host_organisation_id',
      status: 'text internal grants.application.status',
      submitted_at: 'timestamptz internal grants.application.submitted_at',
      submitted_late: 'boolean internal grants.application.submitted_late',
      withdrawn_at: 'timestamptz? internal grants.application.withdrawn_at',
      outcome: 'text? internal grants.decision.outcome,grants.decision.released_at',
      commitment_id:
        'uuid? internal grants.decision.id,grants.decision.outcome,grants.decision.released_at',
      created_at: 'timestamptz internal grants.application.created_at',
    },
  },
  grants_score: {
    key: 'id',
    columns: {
      id: 'uuid internal grants.score.id',
      application_id: 'uuid internal grants.assignment.application_id',
      round_id: 'uuid internal grants.assignment.round_id',
      stage_id: 'uuid internal grants.score.stage_id',
      assignment_id: 'uuid internal grants.score.assignment_id',
      criterion_id: 'uuid internal grants.score.criterion_id',
      criterion: 'text internal grants.rubric_criterion.label',
      weight: 'integer internal grants.rubric_criterion.weight',
      score: 'integer internal grants.score.score',
      submitted_at: 'timestamptz internal grants.assignment.submitted_at',
    },
  },
};

/** Volunteers at its first version, where every volunteer named a person. */
const volunteersAtFirst = {
  volunteer_role: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.role.id',
      title: 'text internal volunteers.role.title',
      status: 'text internal volunteers.role.status',
      places: 'integer? internal volunteers.role.places',
      closes_on: 'date? internal volunteers.role.closes_on',
      created_at: 'timestamptz internal volunteers.role.created_at',
    },
  },
  volunteer: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.volunteer.id',
      person_id: 'uuid internal volunteers.volunteer.person_id',
      since_on: 'date internal volunteers.volunteer.since_on',
      left_on: 'date? internal volunteers.volunteer.left_on',
    },
  },
  volunteer_involvement: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.involvement.id',
      volunteer_id: 'uuid internal volunteers.involvement.volunteer_id',
      role_id: 'uuid internal volunteers.involvement.role_id',
      stage: 'text internal volunteers.stage.name',
      stage_kind: 'text internal volunteers.stage.kind',
      source: 'text internal volunteers.involvement.source',
      started_on: 'date? internal volunteers.involvement.started_on',
      ended_on: 'date? internal volunteers.involvement.ended_on',
      created_at: 'timestamptz internal volunteers.involvement.created_at',
    },
  },
  volunteer_shift: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.shift.id',
      role_id: 'uuid internal volunteers.shift.role_id',
      starts_at: 'timestamptz internal volunteers.shift.starts_at',
      ends_at: 'timestamptz internal volunteers.shift.ends_at',
      places: 'integer internal volunteers.shift.places',
      status: 'text internal volunteers.shift.status',
    },
  },
  volunteer_booking: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.booking.id',
      shift_id: 'uuid internal volunteers.booking.shift_id',
      volunteer_id: 'uuid internal volunteers.booking.volunteer_id',
      status: 'text internal volunteers.booking.status',
    },
  },
  volunteer_hours: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.hours.id',
      volunteer_id: 'uuid internal volunteers.hours.volunteer_id',
      role_id: 'uuid internal volunteers.hours.role_id',
      worked_on: 'date internal volunteers.hours.worked_on',
      minutes: 'integer internal volunteers.hours.minutes',
      status: 'text internal volunteers.hours.status',
    },
  },
  volunteer_expense: {
    key: 'id',
    columns: {
      id: 'uuid internal volunteers.expense_claim.id',
      volunteer_id: 'uuid internal volunteers.expense_claim.volunteer_id',
      status: 'text internal volunteers.expense_claim.status',
      currency: 'text internal volunteers.expense_claim.currency',
      total_minor: 'bigint internal volunteers.expense_claim.total_minor',
      paid_on: 'date? internal volunteers.expense_claim.paid_on',
      created_at: 'timestamptz internal volunteers.expense_claim.created_at',
    },
  },
} satisfies PublishedDataContract;

/**
 * Each contract as published at each version. A change to a column needs a
 * new version here and in the registry; the old entry stays.
 */
const published: Record<string, Record<number, PublishedDataContract>> = {
  party: {
    1: {
      organisation: {
        key: 'id',
        columns: {
          id: 'uuid internal party.organisation.id',
          status: 'text internal party.party.status',
          name: 'text internal party.organisation.name',
          legal_form: 'text internal party.organisation.legal_form',
          website: 'text? internal party.organisation.website',
          org_id:
            'text? internal party.organisation_identifier.scheme,party.organisation_identifier.identifier',
          org_id_verified:
            'boolean? internal party.organisation_identifier.scheme,party.organisation_identifier.verified_at',
          created_at: 'timestamptz internal party.organisation.created_at',
        },
      },
      person: {
        key: 'id',
        columns: {
          id: 'uuid internal party.person.id',
          status: 'text internal party.party.status',
          created_at: 'timestamptz internal party.person.created_at',
        },
      },
    },
  },
  grants: {
    1: grantsAtFirst,
    // An award to a person, such as a fellowship, names no organisation.
    2: {
      ...grantsAtFirst,
      commitment: {
        ...grantsAtFirst.commitment,
        columns: {
          ...grantsAtFirst.commitment.columns,
          organisation_id: 'uuid? internal grants.application.organisation_id',
        },
      },
    },
  },
  finance: {
    1: {
      finance_payment: {
        key: 'id',
        columns: {
          id: 'uuid internal finance.payment_request.id',
          payee_party_id: 'uuid internal finance.payment_request.payee_party_id',
          source_module: 'text internal finance.payment_request.source_module',
          source_kind: 'text internal finance.payment_request.source_kind',
          source_id: 'uuid internal finance.payment_request.source_id',
          amount_minor: 'bigint internal finance.payment_request.amount_minor',
          currency: 'text internal finance.payment_request.currency',
          due_on: 'date internal finance.payment_request.due_on',
          status: 'text internal finance.payment_request.status',
          requested_at: 'timestamptz internal finance.payment_request.requested_at',
          paid_on: 'date? internal finance.payment_request.paid_on',
          cancelled_at: 'timestamptz? internal finance.payment_request.cancelled_at',
        },
      },
      finance_payment_run: {
        key: 'id',
        columns: {
          id: 'uuid internal finance.payment_run.id',
          status: 'text internal finance.payment_run.status',
          created_at: 'timestamptz internal finance.payment_run.created_at',
          submitted_at: 'timestamptz? internal finance.payment_run.submitted_at',
          released_at: 'timestamptz? internal finance.payment_run.released_at',
          paid_on: 'date? internal finance.payment_run.paid_on',
          cancelled_at: 'timestamptz? internal finance.payment_run.cancelled_at',
        },
      },
      finance_payment_run_item: {
        key: 'id',
        columns: {
          id: 'uuid internal finance.payment_run_item.id',
          run_id: 'uuid internal finance.payment_run_item.run_id',
          payment_id: 'uuid internal finance.payment_run_item.request_id',
          amount_minor: 'bigint internal finance.payment_run_item.amount_minor',
          currency: 'text internal finance.payment_run_item.currency',
        },
      },
      finance_owed: {
        key: 'id',
        columns: {
          id: 'uuid internal finance.owed.id',
          payer_party_id: 'uuid internal finance.owed.payer_party_id',
          kind: 'text internal finance.owed.kind_key,finance.owed_settings.kinds',
          amount_minor: 'bigint internal finance.owed.amount_minor',
          currency: 'text internal finance.owed.currency',
          agreed_on: 'date internal finance.owed.agreed_on',
          source_module: 'text? internal finance.owed.source_module',
          source_kind: 'text? internal finance.owed.source_kind',
          source_id: 'uuid? internal finance.owed.source_id',
          status: 'text internal finance.owed.status',
          closed_at: 'timestamptz? internal finance.owed.closed_at',
          created_at: 'timestamptz internal finance.owed.created_at',
        },
      },
      finance_owed_due: {
        key: 'id',
        columns: {
          id: 'uuid internal finance.owed_due.id',
          owed_id: 'uuid internal finance.owed_plan.owed_id',
          due_on: 'date internal finance.owed_due.due_on',
          amount_minor: 'bigint internal finance.owed_due.amount_minor',
          currency: 'text internal finance.owed.currency',
        },
      },
      finance_owed_receipt: {
        key: 'id',
        columns: {
          id: 'uuid internal finance.owed_receipt.id',
          owed_id: 'uuid internal finance.owed_receipt.owed_id',
          received_on: 'date internal finance.owed_receipt.received_on',
          amount_minor: 'bigint internal finance.owed_receipt.amount_minor',
          currency: 'text internal finance.owed.currency',
          created_at: 'timestamptz internal finance.owed_receipt.created_at',
        },
      },
    },
  },
  cases: {
    1: {
      case_service: {
        key: 'id',
        columns: {
          id: 'uuid internal cases.service.id',
          name: 'text internal cases.service.name',
          archived_at: 'timestamptz? internal cases.service.archived_at',
        },
      },
      case_month: {
        key: 'id',
        columns: {
          id: 'text internal cases.case_event.happened_on,cases.service.id',
          service_id: 'uuid internal cases.service.id',
          month: 'date internal cases.case_event.happened_on',
          referred: 'integer? internal cases.case.id,cases.case_event.happened_on',
          opened: 'integer? internal cases.case.id,cases.case_event.happened_on',
          closed: 'integer? internal cases.case.id,cases.case_event.happened_on',
          declined: 'integer? internal cases.case.id,cases.case_event.happened_on',
          waiting: 'integer? internal cases.case.id,cases.case_event.happened_on',
          open: 'integer? internal cases.case.id,cases.case_event.happened_on',
          wait_days: 'numeric? internal cases.case.referred_on,cases.case.opened_on',
          withheld: 'boolean internal cases.case.id,cases.case_event.happened_on',
        },
      },
    },
  },
  connect: {
    1: {
      agent_proposal: {
        key: 'id',
        columns: {
          id: 'uuid internal connect.agent_proposal.id',
          tool: 'text internal connect.agent_proposal.tool',
          state: 'text internal connect.agent_proposal.state',
          created_at: 'timestamptz internal connect.agent_proposal.created_at',
          expires_at: 'timestamptz internal connect.agent_proposal.expires_at',
          settled_at: 'timestamptz? internal connect.agent_proposal.settled_at',
        },
      },
    },
  },
  crm: {
    1: {
      crm_list: {
        key: 'id',
        columns: {
          id: 'uuid internal crm.list.id',
          archived_at: 'timestamptz? internal crm.list.archived_at',
          created_at: 'timestamptz internal crm.list.created_at',
        },
      },
      crm_list_member: {
        key: 'id',
        columns: {
          id: 'uuid internal crm.list_member.id',
          list_id: 'uuid internal crm.list_member.list_id',
          party_kind: 'text internal party.party.kind',
          organisation_id: 'uuid? internal crm.list_member.party_id,party.party.kind',
          added_at: 'timestamptz internal crm.list_member.created_at',
        },
      },
      crm_interaction: {
        key: 'id',
        columns: {
          id: 'uuid internal crm.interaction.id',
          party_kind: 'text internal party.party.kind',
          organisation_id: 'uuid? internal crm.interaction.party_id,party.party.kind',
          kind: 'text internal crm.interaction.kind',
          recorded_in: 'text internal crm.interaction.source_module',
          occurred_at: 'timestamptz internal crm.interaction.occurred_at',
        },
      },
      crm_relationship: {
        key: 'id',
        columns: {
          id: 'uuid internal crm.relationship.id',
          kind: 'text internal crm.relationship.kind',
          kind_label: 'text? internal crm.relationship_kind.label',
          from_kind: 'text internal crm.relationship.from_kind',
          from_organisation_id:
            'uuid? internal crm.relationship.from_party_id,crm.relationship.from_kind',
          to_kind: 'text internal crm.relationship.to_kind',
          to_organisation_id:
            'uuid? internal crm.relationship.to_party_id,crm.relationship.to_kind',
          starts_on: 'date? internal crm.relationship.starts_on',
          ends_on: 'date? internal crm.relationship.ends_on',
        },
      },
      crm_merge: {
        key: 'id',
        columns: {
          id: 'uuid internal crm.merge_record.id',
          party_kind: 'text internal crm.merge_record.kind',
          action: 'text internal crm.merge_record.action',
          merged_at: 'timestamptz internal crm.merge_record.merged_at',
        },
      },
    },
  },
  assure: {
    1: {
      assure_register_check: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.lookup_snapshot.id',
          organisation_id: 'uuid internal assure.lookup_snapshot.organisation_id',
          registry: 'text internal assure.lookup_snapshot.registry',
          outcome: 'text internal assure.lookup_snapshot.outcome',
          registry_status: 'text? internal assure.lookup_snapshot.registry_status',
          accounts_period_end: 'date? internal assure.lookup_snapshot.accounts_period_end',
          income_minor: 'bigint? internal assure.lookup_snapshot.income_minor',
          income_currency: 'text? internal assure.lookup_snapshot.income_currency',
          expenditure_minor: 'bigint? internal assure.lookup_snapshot.expenditure_minor',
          expenditure_currency: 'text? internal assure.lookup_snapshot.expenditure_currency',
          accounts_overdue: 'boolean? internal assure.lookup_snapshot.accounts_overdue',
          fetched_at: 'timestamptz internal assure.lookup_snapshot.fetched_at',
          latest: 'boolean internal assure.lookup_snapshot.fetched_at',
        },
      },
      assure_screening: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.screening_run.id',
          party_kind: 'text internal party.party.kind',
          organisation_id: 'uuid? internal assure.screening_run.party_id,party.party.kind',
          trigger: 'text internal assure.screening_run.trigger',
          status: 'text internal assure.screening_run.status',
          names_screened: 'integer internal assure.screening_run.names_screened',
          matches_raised: 'integer internal assure.screening_run.matches_raised',
          created_at: 'timestamptz internal assure.screening_run.created_at',
          completed_at: 'timestamptz? internal assure.screening_run.completed_at',
        },
      },
      assure_screening_match: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.screening_match.id',
          screening_id: 'uuid internal assure.screening_match.run_id',
          raised_at: 'timestamptz internal assure.screening_match.created_at',
          outcome: 'text? internal assure.match_decision.outcome',
          reason: 'text? internal assure.match_decision.reason_code',
          decided_at: 'timestamptz? internal assure.match_decision.decided_at',
        },
      },
      assure_checklist: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.checklist.id',
          name: 'text internal assure.checklist.name',
          programme_id: 'uuid? internal assure.checklist.programme_id',
          archived_at: 'timestamptz? internal assure.checklist.archived_at',
          created_at: 'timestamptz internal assure.checklist.created_at',
        },
      },
      assure_checklist_response: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.checklist_response.id',
          checklist_id: 'uuid internal assure.checklist_response.checklist_id',
          application_id: 'uuid internal assure.checklist_response.application_id',
          started_at: 'timestamptz internal assure.checklist_response.created_at',
          completed_at: 'timestamptz? internal assure.checklist_response.completed_at',
        },
      },
      assure_visit: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.monitoring_visit.id',
          organisation_id: 'uuid internal assure.monitoring_visit.organisation_id',
          application_id: 'uuid? internal assure.monitoring_visit.application_id',
          visited_on: 'date internal assure.monitoring_visit.visited_on',
          visit_type: 'text internal assure.monitoring_visit.visit_type',
          planned: 'boolean internal assure.monitoring_visit.planned',
        },
      },
      assure_rating: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.organisation_rating.id',
          organisation_id: 'uuid internal assure.organisation_rating.organisation_id',
          rating: 'text internal assure.organisation_rating.rating',
          rated_at: 'timestamptz internal assure.organisation_rating.created_at',
          latest: 'boolean internal assure.organisation_rating.created_at',
        },
      },
      assure_income: {
        key: 'id',
        columns: {
          id: 'uuid internal assure.organisation_income.id',
          organisation_id: 'uuid internal assure.organisation_income.organisation_id',
          year_end: 'date internal assure.organisation_income.year_end',
          income_minor: 'bigint internal assure.organisation_income.income_minor',
          currency: 'text internal assure.organisation_income.currency',
          source: 'text internal assure.organisation_income.source',
          entered_at: 'timestamptz internal assure.organisation_income.created_at',
        },
      },
    },
  },
  privacy: {
    1: {
      privacy_rights_request: {
        key: 'id',
        columns: {
          id: 'uuid internal privacy.rights_request.id',
          kind: 'text internal privacy.rights_request.kind',
          channel: 'text internal privacy.rights_request.channel',
          identity_check: 'text internal privacy.rights_request.identity_check',
          status: 'text internal privacy.rights_request.clock_state',
          received_on: 'date internal privacy.rights_request.received_on',
          due_on: 'date? internal privacy.rights_request.due_on',
          closed_on: 'date? internal privacy.request_clock_event.occurred_on',
          outcome: 'text? internal privacy.request_clock_event.reason_code',
          on_time:
            'boolean? internal privacy.request_clock_event.occurred_on,privacy.rights_request.due_on',
        },
      },
      privacy_breach: {
        key: 'id',
        columns: {
          id: 'uuid internal privacy.breach.id',
          became_aware_at: 'timestamptz internal privacy.breach.became_aware_at',
          approx_people: 'bigint? internal privacy.breach.approx_subjects',
          approx_records: 'bigint? internal privacy.breach.approx_records',
          risk_level: 'text? internal privacy.breach_assessment.risk_level',
          ico_needed: 'boolean? internal privacy.breach_assessment.notify_ico',
          people_needed: 'boolean? internal privacy.breach_assessment.notify_subjects',
          ico_told_at: 'timestamptz? internal privacy.breach.ico_notified_at',
          ico_on_time:
            'boolean? internal privacy.breach.ico_notified_at,privacy.breach.became_aware_at',
          people_told_at: 'timestamptz? internal privacy.breach.subjects_notified_at',
        },
      },
      privacy_dpia: {
        key: 'id',
        columns: {
          id: 'uuid internal privacy.dpia.id',
          title: 'text internal privacy.dpia.title',
          status: 'text internal privacy.dpia.status',
          created_at: 'timestamptz internal privacy.dpia.created_at',
          signed_off_at: 'timestamptz? internal privacy.dpia.signed_off_at',
          review_on: 'date? internal privacy.dpia.review_on',
        },
      },
      privacy_activity: {
        key: 'id',
        columns: {
          id: 'uuid internal privacy.processing_activity.id',
          name: 'text internal privacy.processing_activity.name',
          legal_basis: 'text internal privacy.processing_activity.legal_basis',
          special_category_condition:
            'text? internal privacy.processing_activity.special_category_condition',
          archived_at: 'timestamptz? internal privacy.processing_activity.archived_at',
          created_at: 'timestamptz internal privacy.processing_activity.created_at',
        },
      },
      privacy_processor: {
        key: 'id',
        columns: {
          id: 'uuid internal privacy.processor.id',
          name: 'text internal privacy.processor.name',
          service: 'text internal privacy.processor.service',
          country_code: 'text internal privacy.processor.country_code',
          contract_signed_on: 'date? internal privacy.processor.contract_signed_on',
          transfer_safeguard: 'text? internal privacy.processor.transfer_safeguard',
          archived_at: 'timestamptz? internal privacy.processor.archived_at',
        },
      },
    },
  },
  passport: {
    1: {
      passport_document: {
        key: 'id',
        columns: {
          id: 'uuid internal passport.document.id',
          kind: 'text internal passport.document_kind.name',
          needed: 'boolean internal passport.document_kind.needed',
          versions: 'integer internal passport.document_version.number',
          approved_on: 'date? internal passport.document_version.approved_on',
          expires_on: 'date? internal passport.document_version.expires_on',
          created_at: 'timestamptz internal passport.document.created_at',
          archived_at: 'timestamptz? internal passport.document.archived_at',
        },
      },
      passport_year: {
        key: 'id',
        columns: {
          id: 'uuid internal passport.profile_year.id',
          ended_on: 'date internal passport.profile_year.ended_on',
          currency: 'text internal passport.profile_year.currency',
          income_minor: 'bigint internal passport.profile_year.income_minor',
          spending_minor: 'bigint internal passport.profile_year.spending_minor',
          reserves_minor: 'bigint? internal passport.profile_year.reserves_minor',
          employees: 'integer? internal passport.profile_year.employees',
          volunteers: 'integer? internal passport.profile_year.volunteers',
          accounts_checked: 'text internal passport.profile_year.accounts_checked',
        },
      },
      passport_share: {
        key: 'id',
        columns: {
          id: 'uuid internal passport.share.id',
          funder: 'text internal passport.funder_connection.funder_name',
          purpose: 'text internal passport.share.purpose',
          status: 'text internal passport.share.status',
          opened_at: 'timestamptz internal passport.share.opened_at',
          closes_on: 'date internal passport.share.closes_on',
          decided_at: 'timestamptz? internal passport.share.decided_at',
          documents: 'integer internal passport.share_document.document_id',
        },
      },
      passport_request: {
        key: 'id',
        columns: {
          id: 'uuid internal passport.profile_request.id',
          organisation_id: 'uuid internal passport.profile_request.organisation_id',
          application_id: 'uuid? internal passport.profile_request.application_id',
          purpose: 'text internal passport.profile_request.purpose',
          status: 'text internal passport.profile_request.status',
          created_at: 'timestamptz internal passport.profile_request.created_at',
          closes_on: 'date internal passport.profile_request.closes_on',
          opened_at: 'timestamptz? internal passport.profile_request.opened_at',
          answered_at: 'timestamptz? internal passport.profile_request.answered_at',
        },
      },
    },
  },
  finder: {
    1: {
      finder_opportunity: {
        key: 'id',
        columns: {
          id: 'uuid internal finder.fund.id',
          funder: 'text internal finder.funder.name',
          name: 'text internal finder.fund.name',
          currency: 'text internal finder.fund.currency',
          smallest_minor: 'bigint? internal finder.fund.smallest_minor',
          largest_minor: 'bigint? internal finder.fund.largest_minor',
          opens_on: 'date? internal finder.fund.opens_on',
          closes_on: 'date? internal finder.fund.closes_on',
          fit_score: 'integer? internal finder.fit_check.score',
          ruled_out: 'boolean? internal finder.fit_check.ruled_out',
          fit_decision: 'text? internal finder.fit_check.decision',
          checked_at: 'timestamptz? internal finder.fit_check.created_at',
          created_at: 'timestamptz internal finder.fund.created_at',
          archived_at: 'timestamptz? internal finder.fund.archived_at',
        },
      },
      finder_bid: {
        key: 'id',
        columns: {
          id: 'uuid internal finder.bid.id',
          opportunity_id: 'uuid? internal finder.bid.fund_id',
          funder: 'text internal finder.funder.name',
          stage: 'text internal finder.stage.name',
          state: 'text internal finder.bid.state',
          currency: 'text internal finder.bid.currency',
          asked_minor: 'bigint? internal finder.bid.asked_minor',
          awarded_minor: 'bigint? internal finder.bid.awarded_minor',
          deadline_on: 'date? internal finder.bid.deadline_on',
          sent_on: 'date? internal finder.bid.sent_on',
          expected_on: 'date? internal finder.bid.expected_on',
          decided_on: 'date? internal finder.bid.decided_on',
          reason: 'text? internal finder.choice.name',
          created_at: 'timestamptz internal finder.bid.created_at',
        },
      },
      finder_report: {
        key: 'id',
        columns: {
          id: 'uuid internal finder.bid_report.id',
          bid_id: 'uuid internal finder.bid_report.bid_id',
          due_on: 'date internal finder.bid_report.due_on',
          sent_on: 'date? internal finder.bid_report.sent_on',
        },
      },
    },
  },
  atlas: {
    1: {
      atlas_gap: {
        key: 'id',
        columns: {
          id: 'uuid internal atlas.gap.id',
          place: 'text? internal atlas.gap.region_code',
          theme: 'text? internal atlas.theme.name',
          stage: 'text internal atlas.gap_stage.name',
          closed: 'boolean internal atlas.gap_stage.closes',
          review_on: 'date? internal atlas.gap.review_on',
          currency: 'text internal atlas.gap.currency',
          grants_then: 'integer internal atlas.gap.grants_then',
          amount_then_minor: 'bigint internal atlas.gap.amount_then_minor',
          own_grants_then: 'integer internal atlas.gap.own_grants_then',
          own_amount_then_minor: 'bigint internal atlas.gap.own_amount_then_minor',
          created_at: 'timestamptz internal atlas.gap.created_at',
          closed_at: 'timestamptz? internal atlas.gap.closed_at',
        },
      },
    },
  },
  engage: {
    1: {
      engage_mailing: {
        key: 'id',
        columns: {
          id: 'uuid internal engage.mailing.id',
          name: 'text internal engage.mailing.name',
          purpose: 'text? internal engage.mailing.purpose',
          audience_kind: 'text? internal engage.mailing.audience_kind',
          status: 'text internal engage.mailing.state',
          created_at: 'timestamptz internal engage.mailing.created_at',
          queued_at: 'timestamptz? internal engage.mailing.queued_at',
          completed_at: 'timestamptz? internal engage.mailing.completed_at',
        },
      },
      engage_delivery: {
        key: 'id',
        columns: {
          id: 'uuid internal engage.delivery.id',
          mailing_id: 'uuid internal engage.delivery.mailing_id',
          status: 'text internal engage.delivery.state',
          reason: 'text? internal engage.delivery.code',
          attempted_at: 'timestamptz? internal engage.delivery.attempted_at',
        },
      },
      engage_story: {
        key: 'id',
        columns: {
          id: 'uuid internal engage.story.id',
          status: 'text internal engage.story.state',
          created_at: 'timestamptz internal engage.story.created_at',
          published_at: 'timestamptz? internal engage.story.published_at',
          withdrawn_at: 'timestamptz? internal engage.story.withdrawn_at',
        },
      },
      engage_event: {
        key: 'id',
        columns: {
          id: 'uuid internal engage.event.id',
          title: 'text internal engage.event.title',
          kind: 'text internal engage.event.kind',
          programme_id: 'uuid? internal engage.event.programme_id',
          starts_on: 'date internal engage.event.starts_on',
          ends_on: 'date? internal engage.event.ends_on',
          capacity: 'integer? internal engage.event.capacity',
          cancelled_at: 'timestamptz? internal engage.event.cancelled_at',
        },
      },
      engage_event_attendee: {
        key: 'id',
        columns: {
          id: 'uuid internal engage.event_attendee.id',
          event_id: 'uuid internal engage.event_attendee.event_id',
          starts_on: 'date internal engage.event.starts_on',
          organisation_id: 'uuid? internal engage.event_attendee.organisation_id',
          status: 'text internal engage.event_attendee.status',
          source: 'text internal engage.event_attendee.source',
        },
      },
    },
  },
  volunteers: {
    1: volunteersAtFirst,
    // A volunteer whose record has been cleared names nobody.
    2: {
      ...volunteersAtFirst,
      volunteer: {
        ...volunteersAtFirst.volunteer,
        columns: {
          ...volunteersAtFirst.volunteer.columns,
          person_id: 'uuid? internal volunteers.volunteer.person_id',
        },
      },
    },
  },
  field: {
    1: {
      field_submission: {
        key: 'id',
        columns: {
          id: 'uuid internal field.submission.id',
          record_kind: 'text internal field.submission.record_kind',
          status: 'text internal field.submission.status',
          clash_count: 'integer internal field.submission.clashed',
          photo_count: 'integer internal field.submission.photo_count',
          captured_at: 'timestamptz internal field.submission.captured_at',
          created_at: 'timestamptz internal field.submission.created_at',
          settled_at: 'timestamptz? internal field.submission.settled_at',
        },
      },
    },
  },
  governance: {
    1: {
      governance_board: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.board.id',
          name: 'text internal governance.board.name',
          kind: 'text internal governance.board.kind',
          parent_id: 'uuid? internal governance.board.parent_id',
          quorum: 'integer? internal governance.board.quorum',
          archived_at: 'timestamptz? internal governance.board.archived_at',
          created_at: 'timestamptz internal governance.board.created_at',
        },
      },
      governance_seat: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.board_member.id',
          board_id: 'uuid internal governance.board_member.board_id',
          person_id: 'uuid internal governance.board_member.person_id',
          role: 'text internal governance.board_member.role',
          started_on: 'date? internal governance.board_member.started_on',
          ended_on: 'date? internal governance.board_member.ended_on',
          term_ends_on: 'date? internal governance.board_member.term_ends_on',
        },
      },
      governance_meeting: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.meeting.id',
          board_id: 'uuid internal governance.meeting.board_id',
          title: 'text internal governance.meeting.title',
          held_on: 'date internal governance.meeting.held_on',
          status: 'text internal governance.meeting.status',
          minutes_approved_at: 'timestamptz? internal governance.meeting.minutes_approved_at',
        },
      },
      governance_attendance: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.meeting_attendance.id',
          meeting_id: 'uuid internal governance.meeting_attendance.meeting_id',
          board_id: 'uuid internal governance.meeting.board_id',
          held_on: 'date internal governance.meeting.held_on',
          person_id: 'uuid internal governance.meeting_attendance.person_id',
          status: 'text internal governance.meeting_attendance.status',
        },
      },
      governance_decision: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.decision_record.id',
          board_id: 'uuid internal governance.decision_record.board_id',
          meeting_id: 'uuid? internal governance.decision_record.meeting_id',
          title: 'text internal governance.decision_record.title',
          outcome: 'text internal governance.decision_record.outcome',
          decided_on: 'date internal governance.decision_record.decided_on',
          votes_for: 'integer? internal governance.decision_record.votes_for',
          votes_against: 'integer? internal governance.decision_record.votes_against',
          votes_abstained: 'integer? internal governance.decision_record.votes_abstained',
        },
      },
      governance_vote: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.vote.id',
          decision_id: 'uuid internal governance.vote.decision_id',
          board_id: 'uuid internal governance.decision_record.board_id',
          decided_on: 'date internal governance.decision_record.decided_on',
          person_id: 'uuid internal governance.vote.person_id',
          choice: 'text internal governance.vote.choice',
        },
      },
      governance_decision_organisation: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.decision_subject.id',
          decision_id: 'uuid internal governance.decision_subject.decision_id',
          organisation_id: 'uuid internal governance.decision_subject.organisation_id',
        },
      },
      governance_delegation_rule: {
        key: 'id',
        columns: {
          id: 'uuid internal governance.delegation_rule.id',
          duty: 'text internal governance.delegation_rule.duty',
          action: 'text? internal governance.delegation_rule.action',
          ceiling_minor: 'bigint? internal governance.delegation_rule.ceiling_minor',
          currency: 'text internal governance.delegation_rule.currency',
          approvers: 'integer internal governance.delegation_rule.approvers',
          holder_kind: 'text internal governance.delegation_rule.holder_kind',
          holder_role: 'text? internal governance.delegation_rule.holder_role',
          holder_team_id: 'uuid? internal governance.delegation_rule.holder_team_id',
          holder_board_id: 'uuid? internal governance.delegation_rule.holder_board_id',
          ends_on: 'date? internal governance.delegation_rule.ends_on',
        },
      },
    },
  },
  funds: {
    1: {
      funds_period: {
        key: 'id',
        columns: {
          id: 'uuid internal funds.period.id',
          name: 'text internal funds.period.name',
          starts_on: 'date internal funds.period.starts_on',
          ends_on: 'date internal funds.period.ends_on',
          closed_at: 'timestamptz? internal funds.period.closed_at',
        },
      },
      funds_fund: {
        key: 'id',
        columns: {
          id: 'uuid internal funds.fund.id',
          name: 'text internal funds.fund.name',
          code: 'text? internal funds.fund.code',
          fund_type: 'text internal funds.fund.type_key,funds.settings.types',
          treatment: 'text internal funds.fund.type_key,funds.settings.types',
          currency: 'text internal funds.fund.currency',
          spend_from: 'date? internal funds.fund.spend_from',
          spend_by: 'date? internal funds.fund.spend_by',
          closed_at: 'timestamptz? internal funds.fund.closed_at',
          created_at: 'timestamptz internal funds.fund.created_at',
        },
      },
      funds_budget: {
        key: 'id',
        columns: {
          id: 'uuid internal funds.budget.id',
          fund_id: 'uuid internal funds.budget.fund_id',
          period_id: 'uuid internal funds.budget.period_id',
          amount_minor: 'bigint internal funds.budget.amount_minor',
          currency: 'text internal funds.budget.currency',
        },
      },
      funds_allocation: {
        key: 'id',
        columns: {
          id: 'uuid internal funds.allocation.id',
          fund_id: 'uuid internal funds.allocation.fund_id',
          used_by: 'text internal funds.allocation.source_module',
          source_kind: 'text internal funds.allocation.source_kind',
          source_id: 'uuid internal funds.allocation.source_id',
          amount_minor: 'bigint internal funds.allocation.amount_minor',
          currency: 'text internal funds.allocation.currency',
          created_at: 'timestamptz internal funds.allocation.created_at',
        },
      },
      funds_budget_move: {
        key: 'id',
        columns: {
          id: 'uuid internal funds.budget_move.id',
          from_fund_id: 'uuid internal funds.budget_move.from_fund_id',
          from_period_id: 'uuid internal funds.budget_move.from_period_id',
          to_fund_id: 'uuid internal funds.budget_move.to_fund_id',
          to_period_id: 'uuid internal funds.budget_move.to_period_id',
          amount_minor: 'bigint internal funds.budget_move.amount_minor',
          currency: 'text internal funds.budget_move.currency',
          status: 'text internal funds.budget_move.status',
          created_at: 'timestamptz internal funds.budget_move.created_at',
          settled_at: 'timestamptz? internal funds.budget_move.settled_at',
        },
      },
    },
  },
  dca: {
    1: {
      dca_project: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.project.id',
          reference: 'text internal dca.project.reference',
          name: 'text internal dca.project.name',
          project_kind: 'text internal dca.project.kind_key,dca.settings.words',
          stage: 'text internal dca.project.stage_key,dca.settings.words',
          phase: 'text internal dca.project.stage_key,dca.settings.words',
          activity: 'text? internal dca.project.activity_key,dca.settings.words',
          starts_on: 'date? internal dca.project.starts_on',
          ends_on: 'date? internal dca.project.ends_on',
          currency: 'text internal dca.project.currency',
          closed_at: 'timestamptz? internal dca.project.closed_at',
          created_at: 'timestamptz internal dca.project.created_at',
        },
      },
      dca_milestone: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.milestone.id',
          project_id: 'uuid internal dca.milestone.project_id',
          name: 'text internal dca.milestone.name',
          due_on: 'date internal dca.milestone.due_on',
          done_on: 'date? internal dca.milestone.done_on',
        },
      },
      dca_partner: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.partner.id',
          project_id: 'uuid internal dca.partner.project_id',
          party_id: 'uuid internal dca.partner.party_id',
          partner_role: 'text internal dca.partner.role_key,dca.settings.words',
          from_on: 'date? internal dca.partner.from_on',
          to_on: 'date? internal dca.partner.to_on',
        },
      },
      dca_budget_line: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.budget_line.id',
          project_id: 'uuid internal dca.budget_line.project_id',
          category: 'text internal dca.budget_line.category_key,dca.settings.words',
          support_cost: 'boolean internal dca.budget_line.category_key,dca.settings.words',
          amount_minor: 'bigint internal dca.budget_line.amount_minor',
        },
      },
      dca_cost: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.cost.id',
          project_id: 'uuid internal dca.cost.project_id',
          category: 'text internal dca.cost.category_key,dca.settings.words',
          support_cost: 'boolean internal dca.cost.category_key,dca.settings.words',
          spent_on: 'date internal dca.cost.spent_on',
          amount_minor: 'bigint internal dca.cost.amount_minor',
        },
      },
      dca_contract: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.contract.id',
          project_id: 'uuid internal dca.contract.project_id',
          supplier_party_id: 'uuid internal dca.contract.supplier_party_id',
          reference: 'text internal dca.contract.reference',
          title: 'text internal dca.contract.title',
          category: 'text internal dca.contract.category_key,dca.settings.words',
          value_minor: 'bigint internal dca.contract.value_minor',
          currency: 'text internal dca.contract.currency',
          signed_on: 'date? internal dca.contract.signed_on',
          starts_on: 'date internal dca.contract.starts_on',
          ends_on: 'date? internal dca.contract.ends_on',
          ended_on: 'date? internal dca.contract.ended_on',
        },
      },
      dca_contract_payment: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.contract_payment.id',
          contract_id: 'uuid internal dca.contract_payment.contract_id',
          due_on: 'date internal dca.contract_payment.due_on',
          amount_minor: 'bigint internal dca.contract_payment.amount_minor',
          status: 'text internal dca.contract_payment.status',
          paid_on: 'date? internal dca.contract_payment.paid_on',
        },
      },
      dca_support: {
        key: 'id',
        columns: {
          id: 'uuid internal dca.support.id',
          grantee_party_id: 'uuid internal dca.support.grantee_party_id',
          grant_id: 'uuid? internal dca.support.grant_id',
          project_id: 'uuid? internal dca.support.project_id',
          support_kind: 'text internal dca.support.kind_key,dca.settings.words',
          given_on: 'date internal dca.support.given_on',
          minutes: 'integer? internal dca.support.minutes',
        },
      },
    },
  },
  fundraising: {
    1: {
      fundraising_campaign: {
        key: 'id',
        columns: {
          id: 'uuid internal fundraising.campaign.id',
          parent_id: 'uuid? internal fundraising.campaign.parent_id',
          name: 'text internal fundraising.campaign.name',
          campaign_kind: 'text internal fundraising.campaign.kind_key,fundraising.settings.words',
          starts_on: 'date? internal fundraising.campaign.starts_on',
          ends_on: 'date? internal fundraising.campaign.ends_on',
          target_minor: 'bigint? internal fundraising.campaign.target_minor',
          currency: 'text internal fundraising.campaign.currency',
          fund_id: 'uuid? internal fundraising.campaign.fund_id',
          closed_at: 'timestamptz? internal fundraising.campaign.closed_at',
        },
      },
      fundraising_ask: {
        key: 'id',
        columns: {
          id: 'uuid internal fundraising.ask.id',
          party_id: 'uuid internal fundraising.ask.party_id',
          ask_kind: 'text internal fundraising.ask.kind_key,fundraising.settings.words',
          stage: 'text internal fundraising.ask.stage_key,fundraising.settings.words',
          outcome: 'text internal fundraising.ask.stage_key,fundraising.settings.words',
          stage_since: 'date internal fundraising.ask.stage_since',
          amount_minor: 'bigint? internal fundraising.ask.amount_minor',
          currency: 'text internal fundraising.ask.currency',
          likelihood: 'integer internal fundraising.ask.likelihood',
          decision_on: 'date? internal fundraising.ask.decision_on',
          campaign_id: 'uuid? internal fundraising.ask.campaign_id',
          fund_id: 'uuid? internal fundraising.ask.fund_id',
          closed_on: 'date? internal fundraising.ask.closed_on',
          created_at: 'timestamptz internal fundraising.ask.created_at',
        },
      },
      fundraising_promise: {
        key: 'id',
        columns: {
          id: 'uuid internal fundraising.promise.id',
          promise_kind: 'text internal fundraising.promise.kind',
          donor_party_id: 'uuid internal fundraising.promise.donor_party_id',
          amount_minor: 'bigint internal fundraising.promise.amount_minor',
          currency: 'text internal fundraising.promise.currency',
          frequency: 'text? internal fundraising.promise.frequency',
          method: 'text internal fundraising.promise.method_key,fundraising.settings.words',
          starts_on: 'date internal fundraising.promise.starts_on',
          ends_on: 'date? internal fundraising.promise.ends_on',
          stopped_on: 'date? internal fundraising.promise.stopped_on',
          campaign_id: 'uuid? internal fundraising.promise.campaign_id',
          fund_id: 'uuid? internal fundraising.promise.fund_id',
        },
      },
      fundraising_legacy: {
        key: 'id',
        columns: {
          id: 'uuid internal fundraising.legacy.id',
          share: 'text internal fundraising.legacy.share',
          stage: 'text internal fundraising.legacy.stage_key,fundraising.settings.words',
          outcome: 'text internal fundraising.legacy.stage_key,fundraising.settings.words',
          told_on: 'date internal fundraising.legacy.told_on',
          estimate_minor: 'bigint? internal fundraising.legacy.estimate_minor',
          currency: 'text internal fundraising.legacy.currency',
          expected_on: 'date? internal fundraising.legacy.expected_on',
          campaign_id: 'uuid? internal fundraising.legacy.campaign_id',
          fund_id: 'uuid? internal fundraising.legacy.fund_id',
          closed_on: 'date? internal fundraising.legacy.closed_on',
        },
      },
      fundraising_gift: {
        key: 'id',
        columns: {
          id: 'uuid internal fundraising.gift.id',
          donor_party_id: 'uuid? internal fundraising.gift.donor_party_id',
          received_on: 'date internal fundraising.gift.received_on',
          amount_minor: 'bigint internal fundraising.gift.amount_minor',
          currency: 'text internal fundraising.gift.currency',
          method: 'text internal fundraising.gift.method_key,fundraising.settings.words',
          campaign_id: 'uuid? internal fundraising.gift.campaign_id',
          fund_id: 'uuid? internal fundraising.gift.fund_id',
          promise_id: 'uuid? internal fundraising.gift.promise_id',
          legacy_id: 'uuid? internal fundraising.gift.legacy_id',
          ask_id: 'uuid? internal fundraising.gift.ask_id',
        },
      },
      fundraising_claim: {
        key: 'id',
        columns: {
          id: 'uuid internal fundraising.claim.id',
          number: 'integer internal fundraising.claim.number',
          status: 'text internal fundraising.claim.status',
          to_on: 'date internal fundraising.claim.to_on',
          gifts: 'integer internal fundraising.claim_line.id',
          donations_minor: 'bigint internal fundraising.claim_line.donation_minor',
          tax_minor:
            'bigint internal fundraising.claim_line.donation_minor,fundraising.claim.rate_percent',
          sent_on: 'date? internal fundraising.claim.sent_on',
          settled_on: 'date? internal fundraising.claim.settled_on',
          received_minor: 'bigint? internal fundraising.claim.received_minor',
        },
      },
    },
  },
  forms: {
    1: {
      forms_form: {
        key: 'id',
        columns: {
          id: 'uuid internal forms.form.id',
          title: 'text internal forms.form.title',
          respondents: 'text internal forms.form.respondents',
          opens_at: 'timestamptz? internal forms.form.opens_at',
          closes_at: 'timestamptz? internal forms.form.closes_at',
          archived_at: 'timestamptz? internal forms.form.archived_at',
          created_at: 'timestamptz internal forms.form.created_at',
        },
      },
      forms_response: {
        key: 'id',
        columns: {
          id: 'uuid internal forms.response.id',
          form_id: 'uuid internal forms.response.form_id',
          form_version_id: 'uuid internal forms.response.form_version_id',
          route: 'text internal forms.response.route',
          respondent_person_id: 'uuid? internal forms.response.respondent_person_id',
          submitted_at: 'timestamptz internal forms.response.submitted_at,forms.response.status',
        },
      },
    },
  },
  impact: {
    1: {
      impact_framework: {
        key: 'id',
        columns: {
          id: 'uuid internal impact.framework.id',
          name: 'text internal impact.framework.name',
          version: 'integer internal impact.framework.version',
          archived_at: 'timestamptz? internal impact.framework.archived_at',
          created_at: 'timestamptz internal impact.framework.created_at',
        },
      },
      impact_outcome: {
        key: 'id',
        columns: {
          id: 'uuid internal impact.outcome.id',
          framework_id: 'uuid internal impact.outcome.framework_id',
          name: 'text internal impact.outcome.name',
          position: 'integer internal impact.outcome.position',
        },
      },
      impact_indicator: {
        key: 'id',
        columns: {
          id: 'uuid internal impact.indicator.id',
          framework_id: 'uuid internal impact.indicator.framework_id',
          outcome_id: 'uuid internal impact.indicator.outcome_id',
          name: 'text internal impact.indicator.name',
          unit: 'text internal impact.indicator.unit',
          unit_label: 'text? internal impact.indicator.unit_label',
          direction: 'text internal impact.indicator.direction',
          aggregation: 'text internal impact.indicator.aggregation',
          position: 'integer internal impact.indicator.position',
        },
      },
      impact_target: {
        key: 'id',
        columns: {
          id: 'uuid internal impact.target.id',
          framework_id: 'uuid internal impact.target.framework_id',
          indicator_id: 'uuid internal impact.target.indicator_id',
          programme_id: 'uuid? internal impact.target.programme_id',
          period_start: 'date internal impact.target.period_start',
          period_end: 'date internal impact.target.period_end',
          baseline: 'numeric? internal impact.target.baseline',
          target: 'numeric internal impact.target.target',
        },
      },
      impact_result: {
        key: 'id',
        columns: {
          id: 'uuid internal impact.result.id',
          framework_id: 'uuid internal impact.result.framework_id',
          indicator_id: 'uuid internal impact.result.indicator_id',
          programme_id: 'uuid? internal impact.result.programme_id',
          application_id: 'uuid? internal impact.result.application_id',
          period_start: 'date internal impact.result.period_start',
          period_end: 'date internal impact.result.period_end',
          value: 'numeric internal impact.result.value',
          source: 'text internal impact.result.source',
          recorded_at: 'timestamptz internal impact.result.created_at',
        },
      },
    },
  },
  people: {
    1: {
      vacancy: {
        key: 'id',
        columns: {
          id: 'uuid internal people.vacancy.id',
          title: 'text internal people.vacancy.title',
          reference: 'text internal people.vacancy.reference',
          status: 'text internal people.vacancy.status',
          posts: 'integer internal people.vacancy.posts',
          contract: 'text? internal people.list_item.name',
          closes_at: 'timestamptz? internal people.vacancy.closes_at',
          opened_at: 'timestamptz? internal people.vacancy.opened_at',
          closed_at: 'timestamptz? internal people.vacancy.closed_at',
          created_at: 'timestamptz internal people.vacancy.created_at',
        },
      },
      job_application: {
        key: 'id',
        columns: {
          id: 'uuid internal people.candidate.id',
          vacancy_id: 'uuid internal people.candidate.vacancy_id',
          source: 'text internal people.candidate.source',
          heard: 'text? internal people.list_item.name',
          stage: 'text internal people.stage.name',
          stage_kind: 'text internal people.stage.kind',
          applied_at: 'timestamptz internal people.candidate.applied_at',
          ended_at: 'timestamptz? internal people.candidate.ended_at',
        },
      },
      job_application_move: {
        key: 'id',
        columns: {
          id: 'uuid internal people.stage_move.id',
          application_id: 'uuid internal people.stage_move.candidate_id',
          stage: 'text internal people.stage.name',
          stage_kind: 'text internal people.stage.kind',
          reason: 'text? internal people.list_item.name',
          created_at: 'timestamptz internal people.stage_move.created_at',
        },
      },
      job_interview: {
        key: 'id',
        columns: {
          id: 'uuid internal people.slot.id',
          vacancy_id: 'uuid internal people.slot.vacancy_id',
          application_id: 'uuid? internal people.slot.candidate_id',
          starts_at: 'timestamptz internal people.slot.starts_at',
          outcome: 'text? internal people.slot.outcome',
        },
      },
      job_offer: {
        key: 'id',
        columns: {
          id: 'uuid internal people.offer.id',
          application_id: 'uuid internal people.offer.candidate_id',
          status: 'text internal people.offer.status',
          starts_on: 'date? internal people.offer.starts_on',
          replied_at: 'timestamptz? internal people.offer.answered_at',
          created_at: 'timestamptz internal people.offer.created_at',
        },
      },
    },
  },
  membership: {
    1: {
      member_grade: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.grade.id',
          name: 'text internal membership.grade.name',
          who: 'text internal membership.grade.who',
          months: 'integer? internal membership.grade.months',
          price_minor: 'bigint internal membership.grade.price_minor',
          development_target: 'numeric? internal membership.grade.development_target',
          archived_at: 'timestamptz? internal membership.grade.archived_at',
        },
      },
      member: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.member.id',
          person_id: 'uuid? internal membership.member.person_id',
          organisation_id: 'uuid? internal membership.member.organisation_id',
          status: 'text internal membership.member.status',
          grade_id: 'uuid internal membership.member.grade_id',
          joined_on: 'date? internal membership.member.joined_on',
          ended_on: 'date? internal membership.member.ended_on',
          leaving_reason: 'text? internal membership.list_item.name',
          created_at: 'timestamptz internal membership.member.created_at',
        },
      },
      member_application: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.application.id',
          member_id: 'uuid internal membership.application.member_id',
          kind: 'text internal membership.application.kind',
          grade_id: 'uuid internal membership.application.grade_id',
          source: 'text internal membership.application.source',
          status: 'text internal membership.application.status',
          created_at: 'timestamptz internal membership.application.created_at',
          decided_at: 'timestamptz? internal membership.application.decided_at',
        },
      },
      member_term: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.term.id',
          member_id: 'uuid internal membership.term.member_id',
          grade_id: 'uuid internal membership.term.grade_id',
          starts_on: 'date internal membership.term.starts_on',
          ends_on: 'date? internal membership.term.ends_on',
        },
      },
      member_charge: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.charge.id',
          member_id: 'uuid internal membership.charge.member_id',
          kind: 'text internal membership.charge.kind',
          amount_minor: 'bigint internal membership.charge.amount_minor',
          currency: 'text internal membership.charge.currency',
          due_on: 'date internal membership.charge.due_on',
          status: 'text internal membership.charge.status',
          settled_on: 'date? internal membership.charge.settled_on',
          grade_id: 'uuid? internal membership.charge.grade_id',
        },
      },
      member_payment: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.payment.id',
          charge_id: 'uuid internal membership.payment.charge_id',
          kind: 'text internal membership.payment.kind',
          amount_minor: 'bigint internal membership.payment.amount_minor',
          paid_on: 'date internal membership.payment.paid_on',
        },
      },
      member_booking: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.booking.id',
          event_id: 'uuid internal membership.booking.event_id',
          member_id: 'uuid internal membership.booking.member_id',
          status: 'text internal membership.booking.status',
          created_at: 'timestamptz internal membership.booking.created_at',
        },
      },
      member_activity: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.activity.id',
          member_id: 'uuid internal membership.activity.member_id',
          done_on: 'date internal membership.activity.done_on',
          kind: 'text internal membership.list_item.name',
          amount: 'numeric internal membership.activity.amount',
        },
      },
      member_review: {
        key: 'id',
        columns: {
          id: 'uuid internal membership.review_member.id',
          review_id: 'uuid internal membership.review_member.review_id',
          member_id: 'uuid internal membership.review_member.member_id',
          year_starts_on: 'date internal membership.review.starts_on',
          status: 'text internal membership.review_member.status',
          decided_at: 'timestamptz? internal membership.review_member.decided_at',
        },
      },
    },
  },
};

/** Tables and columns a version took after it was published, by module and version. */
const additions: Record<string, Record<number, string[]>> = {
  // An application's budget lines, and a released award's instalments.
  grants: {
    2: [
      // The award as it stands after approved changes, beside the award as released (#737).
      'commitment.current_amount_minor',
      'grants_application_country',
      // The funder's own list and yes-or-no fields on each grant (#180).
      'grants_application_field',
      'grants_budget_line',
      'grants_payment',
      'grants_agreement',
      'grants_award_condition',
      'grants_variation',
      'grants_closeout',
      'grants_fellowship',
      'grants_vote',
    ],
  },
  // The registers of risks, policies and incidents (#394).
  governance: {
    1: ['governance_risk', 'governance_risk_rating', 'governance_policy', 'governance_incident'],
  },
  // What a result is from: a progress report (#397), the charity's own project (ADR 0074),
  // a form, or a casework service (ADR 0092).
  impact: {
    1: [
      'impact_indicator.currency',
      'impact_result.report_id',
      'impact_result.project_id',
      'impact_result.form_id',
      'impact_result.case_service_id',
    ],
  },
  // What a project buys and the quotes for it.
  dca: { 1: ['dca_contract.purchase_id', 'dca_purchase', 'dca_quote'] },
  // Answers to questions classified public or internal, one row each.
  forms: { 1: ['forms_answer'] },
  // What was given back of each gift, by the day it went (#1020).
  fundraising: { 1: ['fundraising_given_back'] },
  // What the accounts said was in each fund (ADR 0102).
  funds: { 1: ['funds_accounts_figure'] },
  // Verified identifiers as columns, and every identifier as a bridge (#214).
  party: {
    1: [
      'organisation.identifier_gb_chc',
      'organisation.identifier_gb_sc',
      'organisation.identifier_gb_nic',
      'organisation.identifier_gb_coh',
      'organisation.identifier_gb_mpr',
      'organisation.identifier_xi_ror',
      'organisation_identifier',
      // The funder's own list and yes-or-no fields on each organisation (#180).
      'organisation_field',
    ],
  },
};

const contracts = Object.values(dataContracts).filter((value) => value !== null);

/** Every source the contracts name, at `level`, unless `levels` says otherwise. */
function classify(level: string, levels: Record<string, string> = {}): ClassificationLookup {
  const map: Record<string, Record<string, { sensitivity: string }>> = {};
  for (const contract of contracts) {
    for (const table of Object.values(contract.tables)) {
      for (const { from, class: declared } of Object.values(table.columns)) {
        if (from === 'module') continue;
        for (const source of from) {
          const dot = source.lastIndexOf('.');
          (map[source.slice(0, dot)] ??= {})[source.slice(dot + 1)] = {
            sensitivity: levels[source] ?? (level === 'declared' ? declared : level),
          };
        }
      }
    }
  }
  return map;
}

/** A copy of a contract with one column replaced. */
function withColumn(
  contract: DataContract,
  table: string,
  column: string,
  value: object | undefined,
): DataContract {
  const was = contract.tables[table];
  if (was === undefined) throw new Error(`No table ${table}.`);
  const columns = Object.fromEntries(
    Object.entries(was.columns).filter(([name]) => name !== column),
  ) as Record<string, unknown>;
  if (value !== undefined) columns[column] = { ...was.columns[column], ...value };
  return { ...contract, tables: { ...contract.tables, [table]: { ...was, columns } } } as never;
}

describe('the data contract registry', () => {
  it('has a slot for party, grants and each later module, all known modules', () => {
    expect(Object.keys(dataContracts)).toEqual([
      'party',
      'grants',
      'crm',
      'assure',
      'forms',
      'privacy',
      'insight',
      'impact',
      'finance',
      'governance',
      'engage',
      'connect',
      'dca',
      'funds',
      'people',
      'volunteers',
      'field',
      'finder',
      'fundraising',
      'cases',
      'membership',
      'assist',
      'atlas',
      'passport',
    ]);
    for (const [module, contract] of Object.entries(dataContracts)) {
      expect(moduleIds).toContain(module);
      if (contract !== null) expect(contract.module).toBe(module);
    }
  });

  it('holds grants at version 2, party, forms, impact, finance, governance, funds, the Field App, Case Management, Integrations, Activities and Fundraising at version 1, and the later slots empty', () => {
    expect(dataContracts.party.version).toBe(1);
    expect(dataContracts.grants.version).toBe(2);
    expect(dataContracts.forms.version).toBe(1);
    expect(Object.keys(dataContracts.forms.tables)).toEqual([
      'forms_form',
      'forms_response',
      'forms_answer',
    ]);
    expect(Object.keys(dataContracts.party.tables)).toEqual([
      'organisation',
      'organisation_identifier',
      'organisation_field',
      'person',
    ]);
    expect(Object.keys(dataContracts.grants.tables)).toEqual([
      'programme',
      'commitment',
      'grants_round',
      'grants_application',
      'grants_score',
      'grants_application_country',
      'grants_application_field',
      'grants_budget_line',
      'grants_payment',
      'grants_agreement',
      'grants_award_condition',
      'grants_variation',
      'grants_closeout',
      'grants_fellowship',
      'grants_vote',
    ]);
    expect(dataContracts.finance.version).toBe(1);
    expect(Object.keys(dataContracts.finance.tables)).toEqual([
      'finance_payment',
      'finance_payment_run',
      'finance_payment_run_item',
      'finance_owed',
      'finance_owed_due',
      'finance_owed_receipt',
    ]);
    expect(dataContracts.governance.version).toBe(1);
    expect(Object.keys(dataContracts.governance.tables)).toEqual([
      'governance_board',
      'governance_seat',
      'governance_meeting',
      'governance_attendance',
      'governance_decision',
      'governance_vote',
      'governance_decision_organisation',
      'governance_delegation_rule',
      'governance_risk',
      'governance_risk_rating',
      'governance_policy',
      'governance_incident',
    ]);
    expect(dataContracts.funds.version).toBe(1);
    expect(Object.keys(dataContracts.funds.tables)).toEqual([
      'funds_period',
      'funds_fund',
      'funds_budget',
      'funds_accounts_figure',
      'funds_allocation',
      'funds_budget_move',
    ]);
    expect(dataContracts.field.version).toBe(1);
    expect(Object.keys(dataContracts.field.tables)).toEqual(['field_submission']);
    expect(dataContracts.cases.version).toBe(1);
    expect(Object.keys(dataContracts.cases.tables)).toEqual(['case_service', 'case_month']);
    expect(dataContracts.connect.version).toBe(1);
    expect(Object.keys(dataContracts.connect.tables)).toEqual(['agent_proposal']);
    expect(dataContracts.dca.version).toBe(1);
    expect(Object.keys(dataContracts.dca.tables)).toEqual([
      'dca_project',
      'dca_milestone',
      'dca_partner',
      'dca_budget_line',
      'dca_cost',
      'dca_purchase',
      'dca_quote',
      'dca_contract',
      'dca_contract_payment',
      'dca_support',
    ]);
    expect(dataContracts.fundraising.version).toBe(1);
    expect(Object.keys(dataContracts.fundraising.tables)).toEqual([
      'fundraising_campaign',
      'fundraising_ask',
      'fundraising_promise',
      'fundraising_legacy',
      'fundraising_gift',
      'fundraising_given_back',
      'fundraising_claim',
    ]);
    expect(dataContracts.impact.version).toBe(1);
    expect(Object.keys(dataContracts.impact.tables)).toEqual([
      'impact_framework',
      'impact_outcome',
      'impact_indicator',
      'impact_target',
      'impact_result',
    ]);
    expect(dataContracts.crm.version).toBe(1);
    expect(Object.keys(dataContracts.crm.tables)).toEqual([
      'crm_list',
      'crm_list_member',
      'crm_interaction',
      'crm_relationship',
      'crm_merge',
    ]);
    expect(dataContracts.assure.version).toBe(1);
    expect(Object.keys(dataContracts.assure.tables)).toEqual([
      'assure_register_check',
      'assure_screening',
      'assure_screening_match',
      'assure_checklist',
      'assure_checklist_response',
      'assure_visit',
      'assure_rating',
      'assure_income',
    ]);
    expect(dataContracts.privacy.version).toBe(1);
    expect(Object.keys(dataContracts.privacy.tables)).toEqual([
      'privacy_rights_request',
      'privacy_breach',
      'privacy_dpia',
      'privacy_activity',
      'privacy_processor',
    ]);
    expect(dataContracts.engage.version).toBe(1);
    expect(Object.keys(dataContracts.engage.tables)).toEqual([
      'engage_mailing',
      'engage_delivery',
      'engage_story',
      'engage_event',
      'engage_event_attendee',
    ]);
    expect(dataContracts.passport.version).toBe(1);
    expect(Object.keys(dataContracts.passport.tables)).toEqual([
      'passport_document',
      'passport_year',
      'passport_share',
      'passport_request',
    ]);
    expect(dataContracts.atlas.version).toBe(1);
    expect(Object.keys(dataContracts.atlas.tables)).toEqual(['atlas_gap']);
    expect(dataContracts.finder.version).toBe(1);
    expect(Object.keys(dataContracts.finder.tables)).toEqual([
      'finder_opportunity',
      'finder_bid',
      'finder_report',
    ]);
    const later = switchableModuleIds.filter((id) => !moduleReady(id));
    for (const module of ['insight', ...later] as const) {
      expect(dataContracts[module]).toBeNull();
    }
  });

  it('keeps every contract as published at its version', () => {
    for (const contract of contracts) {
      const was = published[contract.module]?.[contract.version];
      if (was === undefined)
        throw new Error(`${contract.module} ${contract.version} is not published here.`);
      const { breaking, added } = dataContractChanges(was, contract);
      expect(breaking, contract.module).toEqual([]);
      expect(added, contract.module).toEqual(additions[contract.module]?.[contract.version] ?? []);
    }
  });

  it('matches the real classification map, column by column', async () => {
    // Loaded by path at run time: the db package depends on this one, not the other way.
    const { dirname } = import.meta as unknown as { dirname: string };
    const { classification } = (await import(`${dirname}/../../../db/classification.ts`)) as {
      classification: ClassificationLookup;
    };
    for (const contract of contracts) {
      expect(dataContractProblems(contract, classification), contract.module).toEqual([]);
    }
  });

  it('is sound against a map that classes every source as its column', () => {
    for (const contract of contracts) {
      expect(dataContractProblems(contract, classify('declared'))).toEqual([]);
    }
  });

  it('calls a programme a programme, never by its retired name (ADR 0016)', () => {
    // In Fund Accounting, and where Fundraising names one, a fund is the pot of money, never a programme.
    const potsOfMoney = ['funds', 'fundraising'];
    for (const contract of contracts.filter(({ module }) => !potsOfMoney.includes(module))) {
      for (const [name, table] of Object.entries(contract.tables)) {
        expect(name).not.toMatch(/(?:^|_)fun[d](?:_|$)/);
        for (const column of Object.keys(table.columns))
          expect(column).not.toMatch(/(?:^|_)fun[d](?:_|$)/);
      }
    }
  });

  it('types a contribution by its slot: version 2 for grants, none for insight', () => {
    expectTypeOf<DataContractVersion<'grants'>>().toEqualTypeOf<2>();
    expectTypeOf<DataContractVersion<'insight'>>().toBeNever();
    expectTypeOf<WarehouseContribution<'party', unknown>['contractVersion']>().toEqualTypeOf<
      1 | undefined
    >();
  });

  it('checks a contribution against its slot', () => {
    expect(contributionProblems({ module: 'grants', contractVersion: 2 })).toEqual([]);
    expect(contributionProblems({ module: 'grants' })).toEqual([
      'The grants contribution must emit data contract version 2.',
    ]);
    expect(contributionProblems({ module: 'party', contractVersion: 2 })).toHaveLength(1);
    expect(contributionProblems({ module: 'insight', contractVersion: 1 })).toEqual([
      'insight has no data contract.',
    ]);
    expect(contributionProblems({ module: 'platform' })).toEqual([
      'platform has no data contract.',
    ]);
  });
});

describe('defineDataContract', () => {
  const party = {
    organisation: dataContracts.party.tables.organisation.columns,
    person: dataContracts.party.tables.person.columns,
  };
  const classes = Object.fromEntries(
    Object.entries(party).map(([table, columns]) => [
      table,
      Object.fromEntries(Object.entries(columns).map(([name, value]) => [name, value.class])),
    ]),
  ) as unknown as DataContractClasses<'party'>;

  it('takes types and sources from the model, adding only the class', () => {
    expect(dataContracts.party.tables.person.columns.id).toEqual({
      type: 'uuid',
      nullable: false,
      from: ['party.person.id'],
      class: 'internal',
    });
  });

  it('refuses a personal or special category class, even through a cast', () => {
    for (const level of ['personal', 'special_category']) {
      const bad = { ...classes, person: { ...classes.person, status: level } } as never;
      expect(() => defineDataContract('party', 1, bad)).toThrow(
        'person.status must be public or internal.',
      );
    }
  });

  it('refuses a model column whose source never leaves', () => {
    // The model names none today; a contract built over one would fail here.
    expect(
      Object.values(dataContracts.grants.tables)
        .flatMap(({ columns }) =>
          Object.values(columns).flatMap(({ from }) => (from === 'module' ? [] : from)),
        )
        .filter((source) => /monitoring|\.answers$/.test(source)),
    ).toEqual([]);
  });

  it('refuses a missing or extra column, another module’s table and a bad version', () => {
    const short: Record<string, string> = { ...classes.person };
    delete short['status'];
    expect(() => defineDataContract('party', 1, { ...classes, person: short } as never)).toThrow(
      'must class every column of person once',
    );
    const extra = { ...classes, person: { ...classes.person, email: 'internal' } } as never;
    expect(() => defineDataContract('party', 1, extra)).toThrow('every column of person');
    const other = { ...classes, grants_score: {} } as never;
    expect(() => defineDataContract('party', 1, other)).toThrow(
      'party does not feed the table grants_score.',
    );
    expect(() => defineDataContract('party', 0, classes)).toThrow('whole number from 1');
    expect(() => defineDataContract('party', 1.5, classes)).toThrow('whole number from 1');
  });
});

describe('dataContractProblems', () => {
  const grants = dataContracts.grants;

  it('fails a column whose source is personal or special category', () => {
    for (const level of ['personal', 'special_category']) {
      const map = classify('declared', { 'grants.score.score': level });
      expect(dataContractProblems(grants, map)).toEqual([
        `grants_score.score comes from grants.score.score, which is ${level}.`,
      ]);
    }
  });

  it('fails a column whose source the map does not list', () => {
    const map = classify('declared');
    const rest = { ...map['grants.score'] };
    delete rest['score'];
    expect(dataContractProblems(grants, { ...map, 'grants.score': rest })).toEqual([
      'grants_score.score comes from grants.score.score, which the classification map does not list.',
    ]);
  });

  it('fails a class that is not its sources’ most sensitive level', () => {
    const map = classify('declared', { 'grants.round.title': 'internal' });
    expect(dataContractProblems(grants, map)).toEqual([
      'grants_round.title is classed public, but its sources are internal.',
    ]);
    const wider = withColumn(grants, 'grants_score', 'score', { class: 'public' });
    expect(dataContractProblems(wider, classify('declared'))).toEqual([
      'grants_score.score is classed public, but its sources are internal.',
    ]);
  });

  it('fails a personal class written past the types, and a public module id', () => {
    const personal = withColumn(grants, 'grants_score', 'score', { class: 'personal' });
    expect(dataContractProblems(personal, classify('declared'))).toContain(
      'grants_score.score must be public or internal.',
    );
    const module = withColumn(grants, 'programme', 'source_module', { class: 'public' });
    expect(dataContractProblems(module, classify('declared'))).toEqual([
      'programme.source_module holds a module id, so is internal.',
    ]);
  });

  it('fails a monitoring answer or an application’s answers, whatever their class', () => {
    const declared = classify('declared');
    const map = {
      ...declared,
      'grants.monitoring_response': { region: { sensitivity: 'internal' } },
      'grants.application': {
        ...declared['grants.application'],
        answers: { sensitivity: 'internal' },
      },
    };
    for (const source of ['grants.monitoring_response.region', 'grants.application.answers']) {
      const named = withColumn(grants, 'grants_score', 'score', { from: [source] });
      expect(dataContractProblems(named, map)).toEqual([
        `grants_score.score names ${source}, which never leaves.`,
      ]);
    }
  });

  it('takes a visit to a grant holder for no monitoring answer, and nothing else', () => {
    const visit = 'assure.monitoring_visit.visit_type';
    expect(dataContracts.assure.tables.assure_visit.columns.visit_type?.from).toEqual([visit]);
    expect(dataContractProblems(dataContracts.assure, classify('declared'))).toEqual([]);
    const map = {
      ...classify('declared'),
      'assure.monitoring_answer': { visit_type: { sensitivity: 'internal' } },
      'grants.monitoring_visit': { visit_type: { sensitivity: 'internal' } },
    };
    for (const source of [
      'assure.monitoring_answer.visit_type',
      'grants.monitoring_visit.visit_type',
    ]) {
      const named = withColumn(dataContracts.assure, 'assure_visit', 'visit_type', {
        from: [source],
      });
      expect(dataContractProblems(named, map)).toEqual([
        `assure_visit.visit_type names ${source}, which never leaves.`,
      ]);
    }
  });

  it('passes answers classified field by field only into a column that says how high they go', () => {
    const special = {
      sensitivity: 'special_category',
      perField: { versionColumn: 'form_version_id' },
    };
    const map = {
      ...classify('declared'),
      'grants.application': { ...classify('declared')['grants.application'], answers: special },
    };
    const source = 'grants.application.answers' as const;
    const upTo = withColumn(grants, 'grants_score', 'score', { from: [source], upTo: 'internal' });
    expect(dataContractProblems(upTo, map)).toEqual([]);
    const tooHigh = withColumn(grants, 'grants_score', 'score', {
      from: [source],
      upTo: 'internal',
      class: 'public',
    });
    expect(dataContractProblems(tooHigh, map)).toEqual([
      'grants_score.score is classed public, but its sources are internal.',
    ]);
    expect(dataContracts.forms.tables.forms_answer.columns.value).toMatchObject({
      from: ['forms.response.answers'],
      upTo: 'internal',
      class: 'internal',
    });
  });
});

describe('dataContractChanges', () => {
  const grants = dataContracts.grants;
  const was = publishDataContract(grants);

  it('finds a removed, renamed, retyped, re-sourced or reclassed column', () => {
    const { score } = grants.tables.grants_score.columns;
    expect(
      dataContractChanges(was, withColumn(grants, 'grants_score', 'score', undefined)),
    ).toEqual({
      breaking: ['grants_score.score removed'],
      added: [],
    });
    const renamed = withColumn(
      withColumn(grants, 'grants_score', 'score', undefined),
      'grants_score',
      'points',
      score,
    );
    expect(dataContractChanges(was, renamed)).toEqual({
      breaking: ['grants_score.score removed'],
      added: ['grants_score.points'],
    });
    for (const change of [
      { type: 'text' },
      { nullable: true },
      { from: ['grants.score.points'] },
      { class: 'public' },
    ]) {
      expect(dataContractChanges(was, withColumn(grants, 'grants_score', 'score', change))).toEqual(
        { breaking: ['grants_score.score changed'], added: [] },
      );
    }
  });

  it('finds an added column or table, and a removed table or changed key', () => {
    const { score } = grants.tables.grants_score.columns;
    expect(dataContractChanges(was, withColumn(grants, 'grants_score', 'band', score))).toEqual({
      breaking: [],
      added: ['grants_score.band'],
    });
    const { grants_score: scores, ...fewer } = grants.tables;
    expect(dataContractChanges(was, { ...grants, tables: fewer }).breaking).toEqual([
      'grants_score removed',
    ]);
    const more = { ...grants, tables: { ...grants.tables, grants_extra: scores } };
    expect(dataContractChanges(was, more).added).toEqual(['grants_extra']);
    const rekeyed = {
      ...grants,
      tables: { ...grants.tables, grants_score: { ...scores, key: 'score' } },
    };
    expect(dataContractChanges(was, rekeyed).breaking).toEqual(['grants_score key changed']);
  });
});
