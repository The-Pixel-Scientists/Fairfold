// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the cases schema (migration 0438, ADR 0081): the
// people an organisation supports, and their cases.
//
// Anything written about a person's situation is special category, because
// needing help is so often about health, family or belief: why they were
// referred, notes, answers, goals, flags and what changed for them. Names and
// contact details are personal. Ids, references, stages, dates and the
// organisation's own codes are internal. A flag's kind and level are not:
// that someone has one says something about them.
//
// The words go when the service's keeping time after the case closed is over
// (cases.service.keep_months), or the person is erased: cases.erase() clears
// them. The rows, their dates and stages stay for the tenant's lifetime, for
// the totals. RetentionRule has no kind for a period held on another table's
// row, so the map states the row's own.
//
// Nothing here is exported in a subject access file: someone on the case
// releases a copy (ADR 0081).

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

const key = { tenant_id: internal, id: internal } as const;
const changed = {
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const cases = {
  'cases.setting': {
    ...key,
    lists: internal,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'cases.service': {
    ...key,
    name: internal,
    description: internal,
    opens_to: internal,
    intake_team_id: internal,
    wait_days: internal,
    contact_days: internal,
    review_days: internal,
    keep_months: internal,
    reminder_days: internal,
    framework_id: internal,
    form_id: internal,
    form_fields: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'cases.assessment_form': {
    ...key,
    name: internal,
    purpose: internal,
    archived_at: internal,
    ...changed,
  },
  'cases.assessment_version': {
    ...key,
    form_id: internal,
    version: internal,
    definition: internal,
    published_at: internal,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'cases.client': {
    ...key,
    given_name: personal,
    family_name: personal,
    known_as: personal,
    pronouns: personal,
    born_on: personal,
    email: personal,
    email_reminders: internal,
    phone: personal,
    address: personal,
    language: personal,
    contact_advice: special,
    emergency_contact: personal,
    person_id: internal,
    merged_from: internal,
    erased_at: internal,
    ...changed,
  },
  'cases.case': {
    ...key,
    reference: internal,
    client_id: internal,
    service_id: internal,
    state: internal,
    restricted: internal,
    restriction_reason: internal,
    priority: internal,
    referral_reason: special,
    referral_source: internal,
    referred_on: internal,
    referrer: personal,
    referrer_contact: personal,
    referrer_organisation_id: internal,
    referrer_merged_from: internal,
    form_response_id: internal,
    opened_on: internal,
    closed_on: internal,
    end_reason: internal,
    end_summary: special,
    review_on: internal,
    last_contact_at: internal,
    erased_at: internal,
    ...changed,
  },
  // Which responses have been taken in, and not as which case.
  'cases.taken_response': { ...key, form_response_id: internal, created_at: internal },
  'cases.case_access': {
    ...key,
    case_id: internal,
    kind: internal,
    membership_id: internal,
    team_id: internal,
    break_glass_id: internal,
    record_type: internal,
    created_at: internal,
    created_by: internal,
  },
  'cases.case_event': {
    ...key,
    case_id: internal,
    kind: internal,
    from_state: internal,
    to_state: internal,
    service_id: internal,
    membership_id: internal,
    team_id: internal,
    happened_on: internal,
    step: internal,
    created_at: internal,
    created_by: internal,
  },
  'cases.assessment': {
    ...key,
    case_id: internal,
    version_id: internal,
    // Every answer in an assessment is about the person's life, so the form's
    // own classes can only be as sensitive as this.
    answers: special,
    done_on: internal,
    finished_at: internal,
    ...changed,
  },
  'cases.goal': {
    ...key,
    case_id: internal,
    title: special,
    detail: special,
    state: internal,
    due_on: internal,
    ended_on: internal,
    ...changed,
  },
  'cases.action': {
    ...key,
    case_id: internal,
    goal_id: internal,
    title: special,
    done_by: internal,
    membership_id: internal,
    other_name: personal,
    due_on: internal,
    done_on: internal,
    ...changed,
  },
  'cases.contact': {
    ...key,
    case_id: internal,
    kind: internal,
    happened_at: internal,
    minutes: internal,
    body: special,
    with_client: internal,
    names_others: internal,
    corrects_id: internal,
    created_at: internal,
    created_by: internal,
  },
  'cases.appointment': {
    ...key,
    case_id: internal,
    kind: internal,
    starts_at: internal,
    minutes: internal,
    place: personal,
    membership_id: internal,
    note: special,
    state: internal,
    ...changed,
  },
  // One email to the client about one appointment: when, and what became of it.
  'cases.appointment_reminder': {
    ...key,
    case_id: internal,
    appointment_id: internal,
    starts_at: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
  'cases.document': {
    ...key,
    case_id: internal,
    file_id: internal,
    title: special,
    kind: internal,
    created_at: internal,
    created_by: internal,
  },
  'cases.flag': {
    ...key,
    case_id: internal,
    kind: special,
    level: special,
    detail: special,
    review_on: internal,
    ended_on: internal,
    ended_by: internal,
    end_note: special,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
  },
  // What a concern said until each change, and who changed it (migration 0650).
  'cases.earlier_flag': {
    ...key,
    case_id: internal,
    flag_id: internal,
    kind: special,
    level: special,
    detail: special,
    review_on: internal,
    created_at: internal,
    created_by: internal,
  },
  'cases.outcome': {
    ...key,
    case_id: internal,
    framework_id: internal,
    outcome_id: internal,
    name: special,
    result: special,
    note: special,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  // How a case had ended each time it was opened again (migration 0650).
  'cases.earlier_closing': {
    ...key,
    case_id: internal,
    closed_on: internal,
    reason: internal,
    summary: special,
    outcomes: special,
    created_at: internal,
  },
  'cases.copy_request': {
    ...key,
    case_id: internal,
    due_on: internal,
    state: internal,
    exemption: internal,
    decided_at: internal,
    decided_by: internal,
    created_at: internal,
    updated_at: internal,
  },
} as const satisfies ClassificationRegistry;

const ofTheCase = { kind: 'join', column: 'case_id', table: 'cases.case' } as const;

export const casesSubjects: SubjectPathRegistry = {
  'cases.client': { kind: 'party', column: 'person_id' },
  'cases.case': { kind: 'join', column: 'client_id', table: 'cases.client' },
  'cases.case_access': ofTheCase,
  'cases.case_event': ofTheCase,
  'cases.assessment': ofTheCase,
  'cases.goal': ofTheCase,
  'cases.action': ofTheCase,
  'cases.contact': ofTheCase,
  'cases.appointment': ofTheCase,
  'cases.appointment_reminder': ofTheCase,
  'cases.document': ofTheCase,
  'cases.flag': ofTheCase,
  'cases.earlier_flag': ofTheCase,
  'cases.outcome': ofTheCase,
  'cases.earlier_closing': ofTheCase,
  'cases.copy_request': ofTheCase,
};

const setUp: ProcessingEntry = {
  purpose: 'casework',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};
const aboutClient: ProcessingEntry = {
  ...setUp,
  dataSubjects: ['client', 'staff_member'],
  dataCategories: ['identity', 'other'],
};
// Support and advice given in confidence (Data Protection Act 2018, Schedule
// 1, paragraphs 17 and 18).
const inConfidence: ProcessingEntry = {
  ...aboutClient,
  article9Condition: 'substantial_public_interest',
};

export const casesProcessing: ProcessingRegistry<typeof cases> = {
  'cases.setting': setUp,
  'cases.service': setUp,
  'cases.assessment_form': setUp,
  'cases.assessment_version': setUp,
  'cases.client': {
    ...inConfidence,
    // The email server is given the address of whoever agreed to reminders.
    processors: ['hosting', 'backup', 'email'],
    dataSubjects: ['client', 'client_contact', 'staff_member'],
    dataCategories: ['identity', 'contact', 'other'],
  },
  'cases.case': {
    ...inConfidence,
    dataSubjects: ['client', 'client_contact', 'staff_member'],
    dataCategories: ['identity', 'contact', 'other'],
  },
  'cases.taken_response': setUp,
  'cases.case_access': aboutClient,
  'cases.case_event': aboutClient,
  'cases.assessment': inConfidence,
  'cases.goal': inConfidence,
  'cases.action': inConfidence,
  'cases.contact': inConfidence,
  'cases.appointment': inConfidence,
  'cases.appointment_reminder': {
    ...aboutClient,
    processors: ['hosting', 'backup', 'email'],
    dataSubjects: ['client'],
    dataCategories: ['other'],
  },
  'cases.document': inConfidence,
  'cases.flag': inConfidence,
  'cases.earlier_flag': inConfidence,
  'cases.outcome': inConfidence,
  'cases.earlier_closing': inConfidence,
  'cases.copy_request': aboutClient,
};
