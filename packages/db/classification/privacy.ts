// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the privacy schema (migrations 0089 to 0091, ADR 0016).
// privacy holds a tenant's rights requests, the breach log, DPIAs and the
// records of processing it adds by hand. Ids, codes, counts, dates and times
// are internal, as are member and person ids, as elsewhere in the map. A
// request's summary, a breach's description, likely consequences and
// assessment rationale, and a DPIA's DPO advice are special category: staff
// routinely describe health or similar data in them, so exports and the
// warehouse must never carry them. A task's title, the measures taken, the
// ICO's reference and a DPIA's screening and risks are personal. Processing
// activities and processors describe the tenant's processing, not a person.
//
// A request, its clock events and its tasks reach their person through the
// request's subject. A breach, its assessments, a DPIA and the registers have
// no column that links them to a person, though breach and DPIA text may name
// one, so they are marked as about no person and keep their classes.
//
// A request, with everything that hangs on it, and a legal hold are kept for
// the tenant's own period after they close, and a breach for the tenant's own
// period after its last change (migration 0435, ADR 0070): six years unless
// the tenant says otherwise, and never under one. Impact assessments and
// records of processing describe work that goes on, so they stay for the
// tenant's lifetime.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  Sensitivity,
  SubjectPathRegistry,
} from '../classification.ts';

const kept = (sensitivity: Sensitivity): FieldClassification => ({
  sensitivity,
  retention: { kind: 'tenant_lifetime' },
});

const internal = kept('internal');
const personal = kept('personal');
const special = kept('special_category');

const keyIn = (rule: FieldClassification) => ({ tenant_id: rule, id: rule }) as const;
const changedIn = (rule: FieldClassification) =>
  ({ created_at: rule, created_by: rule, updated_at: rule, updated_by: rule }) as const;
const key = keyIn(internal);
const changed = changedIn(internal);

/** A year at least, and six unless the tenant has set its own period. */
const under = (policy: string) => (sensitivity: Sensitivity) =>
  ({
    sensitivity,
    retention: { kind: 'tenant_policy', policy, minimumDays: 365, defaultDays: 2190 },
  }) as const satisfies FieldClassification;
const request = under('privacy_rights_request');
const breach = under('privacy_breach');
/** A file handed to somebody is a second copy, so it goes long before its request. */
const handedOver = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 90, from: 'created_at', policy: 'privacy_rights_request' },
} as const satisfies FieldClassification;

export const privacy = {
  'privacy.rights_request': {
    ...keyIn(request('internal')),
    kind: request('internal'),
    subject_person_id: request('internal'),
    received_at: request('internal'),
    received_on: request('internal'),
    channel: request('internal'),
    // Who sent it from the portal (migration 0433).
    sent_by: request('internal'),
    summary: request('special_category'),
    identity_check: request('internal'),
    clock_state: request('internal'),
    due_on: request('internal'),
    export_job_request_id: request('internal'),
    erasure_job_request_id: request('internal'),
    ...changedIn(request('internal')),
  },
  'privacy.request_clock_event': {
    ...keyIn(request('internal')),
    request_id: request('internal'),
    kind: request('internal'),
    occurred_on: request('internal'),
    months: request('internal'),
    reason_code: request('internal'),
    recorded_by: request('internal'),
    created_at: request('internal'),
  },
  'privacy.request_task': {
    ...keyIn(request('internal')),
    request_id: request('internal'),
    title: request('personal'),
    assigned_to: request('internal'),
    module_id: request('internal'),
    due_on: request('internal'),
    completed_by: request('internal'),
    completed_at: request('internal'),
    ...changedIn(request('internal')),
  },
  // What the person and the funder write to each other about a request (migration 0433).
  'privacy.request_message': {
    ...keyIn(request('internal')),
    request_id: request('internal'),
    side: request('internal'),
    body: request('special_category'),
    author_id: request('internal'),
    created_at: request('internal'),
  },
  // A file handed to the person who sent a request, and when they first downloaded it (migration 0467).
  'privacy.request_file': {
    ...keyIn(handedOver),
    request_id: handedOver,
    file_id: handedOver,
    opened_at: handedOver,
    created_at: handedOver,
    created_by: handedOver,
  },
  // Why a person's records may not be erased or swept, until when, and who lifted it (migration 0434).
  'privacy.legal_hold': {
    ...keyIn(request('internal')),
    person_id: request('internal'),
    reason: request('internal'),
    details: request('special_category'),
    review_on: request('internal'),
    lifted_by: request('internal'),
    lifted_at: request('internal'),
    ...changedIn(request('internal')),
  },
  // How the portal takes requests, in the tenant's own words (migration 0433).
  'privacy.portal_setting': {
    ...key,
    takes_requests: internal,
    staff_check: internal,
    introduction: internal,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  // Emails about a request (migrations 0390 and 0433): ids, codes and dates.
  'privacy.request_reminder': {
    ...keyIn(request('internal')),
    request_id: request('internal'),
    kind: request('internal'),
    due_on: request('internal'),
    recipient_membership_id: request('internal'),
    status: request('internal'),
    outcome_code: request('internal'),
    created_at: request('internal'),
    updated_at: request('internal'),
  },
  // Emails about a breach's 72 hours and about reviews (migration 0469): ids, codes and dates.
  // A row goes with its breach or hold, and none stays longer than a breach would.
  'privacy.deadline_reminder': {
    ...keyIn(breach('internal')),
    breach_id: breach('internal'),
    dpia_id: breach('internal'),
    hold_id: breach('internal'),
    kind: breach('internal'),
    due_on: breach('internal'),
    recipient_membership_id: breach('internal'),
    status: breach('internal'),
    outcome_code: breach('internal'),
    created_at: breach('internal'),
    updated_at: breach('internal'),
  },
  'privacy.breach': {
    ...keyIn(breach('internal')),
    became_aware_at: breach('internal'),
    discovered_at: breach('internal'),
    description: breach('special_category'),
    data_categories: breach('internal'),
    approx_subjects: breach('internal'),
    approx_records: breach('internal'),
    consequences: breach('special_category'),
    measures: breach('personal'),
    ico_notified_at: breach('internal'),
    ico_reference: breach('personal'),
    ico_late_reason: breach('internal'),
    ico_recorded_by: breach('internal'),
    ico_recorded_at: breach('internal'),
    subjects_notified_at: breach('internal'),
    subjects_notice_method: breach('internal'),
    subjects_recorded_by: breach('internal'),
    subjects_recorded_at: breach('internal'),
    recorded_by: breach('internal'),
    updated_by: breach('internal'),
    created_at: breach('internal'),
    updated_at: breach('internal'),
  },
  'privacy.breach_assessment': {
    ...keyIn(breach('internal')),
    breach_id: breach('internal'),
    risk_level: breach('internal'),
    notify_ico: breach('internal'),
    notify_subjects: breach('internal'),
    rationale: breach('special_category'),
    assessed_by: breach('internal'),
    created_at: breach('internal'),
  },
  'privacy.processing_activity': {
    ...key,
    name: internal,
    purpose: internal,
    legal_basis: internal,
    special_category_condition: internal,
    data_categories: internal,
    subject_categories: internal,
    recipients: internal,
    transfers_abroad: internal,
    retention: internal,
    security_measures: internal,
    archived_at: internal,
    ...changed,
  },
  'privacy.processor': {
    ...key,
    name: internal,
    service: internal,
    country_code: internal,
    contract_signed_on: internal,
    transfer_safeguard: internal,
    archived_at: internal,
    ...changed,
  },
  'privacy.processing_activity_processor': {
    ...key,
    processing_activity_id: internal,
    processor_id: internal,
    created_by: internal,
    created_at: internal,
  },
  'privacy.dpia': {
    ...key,
    title: internal,
    status: internal,
    screening: personal,
    risks: personal,
    dpo_advice: special,
    signed_off_by: internal,
    signed_off_at: internal,
    review_on: internal,
    ...changed,
  },
  'privacy.dpia_processing_activity': {
    ...key,
    dpia_id: internal,
    processing_activity_id: internal,
    created_by: internal,
    created_at: internal,
  },
} satisfies ClassificationRegistry;

const throughRequest = {
  kind: 'join',
  column: 'request_id',
  table: 'privacy.rights_request',
} as const;

const incident = {
  kind: 'none',
  reason: 'A breach record describes an incident, not a person, and links to no party.',
} as const;
const register = {
  kind: 'none',
  reason: "It records the tenant's processing, not a person.",
} as const;

export const privacySubjects: SubjectPathRegistry = {
  'privacy.rights_request': { kind: 'party', column: 'subject_person_id' },
  'privacy.request_clock_event': throughRequest,
  'privacy.request_task': throughRequest,
  'privacy.request_reminder': throughRequest,
  'privacy.request_message': throughRequest,
  'privacy.request_file': throughRequest,
  'privacy.legal_hold': { kind: 'party', column: 'person_id' },
  'privacy.portal_setting': register,
  'privacy.breach': incident,
  'privacy.deadline_reminder': {
    kind: 'none',
    reason:
      'It records which member of staff was emailed about a date, and holds nothing about a person whose data is involved.',
  },
  'privacy.breach_assessment': incident,
  'privacy.dpia': {
    kind: 'none',
    reason: 'A DPIA assesses a kind of processing, not a person, and links to no party.',
  },
  'privacy.dpia_processing_activity': register,
  'privacy.processing_activity': register,
  'privacy.processing_activity_processor': register,
  'privacy.processor': register,
};

/** Anyone a tenant holds data about may ask, or be caught up in a breach. */
const people: ProcessingEntry['dataSubjects'] = [
  'applicant',
  'applicant_contact',
  'staff_member',
  'reviewer',
];

// Meeting the tenant's data protection duties is a legal obligation (UK
// GDPR Articles 12 to 22, 30 and 33 to 35). Special category text is kept
// to establish and defend the tenant's compliance (Article 9(2)(f)).
const duties = (dataCategories: ProcessingEntry['dataCategories']): ProcessingEntry => ({
  purpose: 'data_protection',
  legalBasis: 'legal_obligation',
  processors: ['hosting', 'backup'],
  dataSubjects: dataCategories.length > 0 ? people : [],
  dataCategories,
});
const withText = (dataCategories: ProcessingEntry['dataCategories']): ProcessingEntry => ({
  ...duties(dataCategories),
  article9Condition: 'legal_claims',
});

export const privacyProcessing: ProcessingRegistry<typeof privacy> = {
  'privacy.rights_request': withText(['identity', 'other']),
  'privacy.request_clock_event': duties(['other']),
  'privacy.request_task': duties(['other']),
  'privacy.request_reminder': duties([]),
  'privacy.request_message': withText(['identity', 'other']),
  'privacy.request_file': {
    ...duties(['identity', 'contact', 'financial', 'other']),
    processors: ['hosting', 'backup', 'malware_scanning'],
  },
  'privacy.legal_hold': withText(['other']),
  'privacy.portal_setting': duties([]),
  'privacy.breach': withText(['other']),
  'privacy.deadline_reminder': duties([]),
  'privacy.breach_assessment': withText(['other']),
  'privacy.processing_activity': duties([]),
  'privacy.processor': duties([]),
  'privacy.processing_activity_processor': duties([]),
  'privacy.dpia': withText(['other']),
  'privacy.dpia_processing_activity': duties([]),
};
