// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Data Protection's own warehouse tables (ADR 0016, #370): rights requests
// and how each ended, breaches with the risk they were judged at and who was
// told, impact assessments, and the organisation's own list of processing
// activities and processors. So Reporting can say how many requests were
// answered in time and how many breaches reached the ICO, as a board asks.
//
// Only ids, codes, counts, dates and the tenant's own names for its
// assessments, activities and processors go, each internal in the
// classification map. Whose request it was never goes, not even as an id:
// that someone asked at all is about them. Nor does a request's summary or
// tasks, a breach's description, consequences or measures, an assessment's
// reasoning, risks or advice, or who dealt with any of it.

import { column, nullable, type WarehouseTable } from './model.ts';

export const privacyTables = {
  privacy_rights_request: {
    module: 'privacy',
    rows: 'Every rights request and how it ended, without whose it was or what they wrote.',
    key: 'id',
    columns: {
      id: column('uuid', 'privacy.rights_request.id'),
      // Such as access or erasure.
      kind: column('text', 'privacy.rights_request.kind'),
      channel: column('text', 'privacy.rights_request.channel'),
      identity_check: column('text', 'privacy.rights_request.identity_check'),
      // running, paused, extended or closed.
      status: column('text', 'privacy.rights_request.clock_state'),
      received_on: column('date', 'privacy.rights_request.received_on'),
      // Null while the clock is stopped.
      due_on: nullable('date', 'privacy.rights_request.due_on'),
      closed_on: nullable('date', 'privacy.request_clock_event.occurred_on'),
      // completed, refused, withdrawn or identity_not_confirmed; null while open.
      outcome: nullable('text', 'privacy.request_clock_event.reason_code'),
      // Whether it closed on or before its due date; null while open.
      on_time: nullable(
        'boolean',
        'privacy.request_clock_event.occurred_on',
        'privacy.rights_request.due_on',
      ),
    },
  },
  privacy_breach: {
    module: 'privacy',
    rows: 'Every breach with its newest risk assessment, without what happened.',
    key: 'id',
    columns: {
      id: column('uuid', 'privacy.breach.id'),
      became_aware_at: column('timestamptz', 'privacy.breach.became_aware_at'),
      approx_people: nullable('bigint', 'privacy.breach.approx_subjects'),
      approx_records: nullable('bigint', 'privacy.breach.approx_records'),
      // unlikely, risk or high_risk; null, with the two below, until it is assessed.
      risk_level: nullable('text', 'privacy.breach_assessment.risk_level'),
      ico_needed: nullable('boolean', 'privacy.breach_assessment.notify_ico'),
      people_needed: nullable('boolean', 'privacy.breach_assessment.notify_subjects'),
      ico_told_at: nullable('timestamptz', 'privacy.breach.ico_notified_at'),
      // Whether the ICO was told within 72 hours; null until it is told.
      ico_on_time: nullable(
        'boolean',
        'privacy.breach.ico_notified_at',
        'privacy.breach.became_aware_at',
      ),
      people_told_at: nullable('timestamptz', 'privacy.breach.subjects_notified_at'),
    },
  },
  privacy_dpia: {
    module: 'privacy',
    rows: 'Every data protection impact assessment, without its answers, risks or advice.',
    key: 'id',
    columns: {
      id: column('uuid', 'privacy.dpia.id'),
      title: column('text', 'privacy.dpia.title'),
      // draft, in_review, signed_off or review_due.
      status: column('text', 'privacy.dpia.status'),
      created_at: column('timestamptz', 'privacy.dpia.created_at'),
      signed_off_at: nullable('timestamptz', 'privacy.dpia.signed_off_at'),
      review_on: nullable('date', 'privacy.dpia.review_on'),
    },
  },
  privacy_activity: {
    module: 'privacy',
    rows: 'Every processing activity the organisation recorded itself, archived ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'privacy.processing_activity.id'),
      name: column('text', 'privacy.processing_activity.name'),
      legal_basis: column('text', 'privacy.processing_activity.legal_basis'),
      special_category_condition: nullable(
        'text',
        'privacy.processing_activity.special_category_condition',
      ),
      archived_at: nullable('timestamptz', 'privacy.processing_activity.archived_at'),
      created_at: column('timestamptz', 'privacy.processing_activity.created_at'),
    },
  },
  privacy_processor: {
    module: 'privacy',
    rows: 'Every processor the organisation recorded, archived ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'privacy.processor.id'),
      name: column('text', 'privacy.processor.name'),
      service: column('text', 'privacy.processor.service'),
      country_code: column('text', 'privacy.processor.country_code'),
      contract_signed_on: nullable('date', 'privacy.processor.contract_signed_on'),
      transfer_safeguard: nullable('text', 'privacy.processor.transfer_safeguard'),
      archived_at: nullable('timestamptz', 'privacy.processor.archived_at'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
