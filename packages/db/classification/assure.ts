// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the assure schema (ADR 0031). Ids, codes,
// versions, similarities, counts and times are internal. Register fields
// take their class from the assure contracts' registryResultClassification:
// an organisation's registered address is personal, as it may be a home
// (ADR 0017), and officers' names are personal. A screened name, a listed
// person's names, dates of birth and nationalities, checklist answers,
// visit findings, follow-ups and captions are personal; the rest of a list
// entry is public. Nothing is special category: no PEP, adverse-media or
// criminal record data is held.
//
// Retention: snapshots, runs, matches, decisions, incomes and ratings are
// kept a fixed 6 years; officer rows 12 months from the lookup, ADR 0027's
// limit for names of people the tenant may not hold as parties. The nightly
// sweep deletes both under due_diligence_records (migration 0495), which
// leaves a match for its last decision, a run for its matches, a snapshot
// for its officers, and anyone on a legal hold. List entries go 90 days after
// their list version is replaced, and a charity register's rows as soon as the
// next download replaces them, since a lookup copies what it needs: the list
// loader deletes both. Checklists are tenant configuration.
// Answers and visits stay with the application or organisation they belong
// to, as those do. Duplicate flags (migration 0110) hold party ids and
// codes only, and stay as long as the parties. Erasure anonymises in place
// through assure.erase_subject (migration 0058): names and free text become
// 'erased' or are cleared, and a person's attendee rows are removed; a flag
// has nothing to clear.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  SubjectPathRegistry,
} from '../classification.ts';

const SIX_YEARS = 2190;
const policy = 'due_diligence_records';

const kept = (
  sensitivity: FieldClassification['sensitivity'],
  retention: FieldClassification['retention'],
): FieldClassification => ({ sensitivity, retention });
const asPersonal = (field: FieldClassification): FieldClassification => ({
  ...field,
  sensitivity: 'personal',
});

const internal = kept('internal', { kind: 'tenant_lifetime' });
const personal = asPersonal(internal);

const list = kept('internal', { kind: 'tenant_lifetime' });
const entry = kept('public', { kind: 'fixed', days: 90, from: 'superseded_at' });
const listed = asPersonal(entry);
/** A charity register's row goes when the next download replaces it (migration 0418). */
const charity = kept('public', { kind: 'tenant_lifetime' });

const looked = kept('internal', { kind: 'fixed', days: SIX_YEARS, from: 'fetched_at', policy });
const officer = kept('internal', { kind: 'fixed', days: 365, from: 'created_at', policy });
const screened = kept('internal', { kind: 'fixed', days: SIX_YEARS, from: 'created_at', policy });
const decided = kept('internal', { kind: 'fixed', days: SIX_YEARS, from: 'decided_at', policy });
const rated = kept('internal', { kind: 'fixed', days: SIX_YEARS, from: 'created_at', policy });

export const assure = {
  'assure.reference_list': {
    id: list,
    source: list,
    published_on: list,
    downloaded_at: list,
    last_checked_at: list,
    sha256: list,
    row_count: list,
    superseded_at: list,
  },
  'assure.sanctions_entry': {
    id: entry,
    list_id: entry,
    designation_id: entry,
    entry_kind: entry,
    name_type: entry,
    name: listed,
    normalised_name: listed,
    regime: entry,
    designated_on: entry,
    dates_of_birth: listed,
    nationalities: listed,
    country: entry,
    superseded_at: entry,
  },
  'assure.register_entry': {
    id: charity,
    list_id: charity,
    scheme: charity,
    identifier: charity,
    name: charity,
    status: charity,
    registered_on: charity,
    removed_on: charity,
    accounts_period_end: charity,
    income_minor: charity,
    expenditure_minor: charity,
    currency: charity,
  },
  'assure.lookup_snapshot': {
    tenant_id: looked,
    id: looked,
    organisation_id: looked,
    registry: looked,
    scheme: looked,
    identifier: looked,
    outcome: looked,
    list_id: looked,
    registry_status: looked,
    registered_name: looked,
    address_line1: asPersonal(looked),
    address_line2: asPersonal(looked),
    address_town: asPersonal(looked),
    address_postcode: asPersonal(looked),
    address_country_code: asPersonal(looked),
    registered_on: looked,
    removed_on: looked,
    accounts_period_end: looked,
    income_minor: looked,
    income_currency: looked,
    expenditure_minor: looked,
    expenditure_currency: looked,
    accounts_overdue: looked,
    fetched_at: looked,
  },
  'assure.lookup_officer': {
    tenant_id: officer,
    id: officer,
    snapshot_id: officer,
    name: asPersonal(officer),
    role: officer,
    person_id: officer,
    linked_by: officer,
    linked_at: officer,
    created_at: officer,
  },
  'assure.screening_run': {
    tenant_id: screened,
    id: screened,
    party_id: screened,
    trigger: screened,
    status: screened,
    list_id: screened,
    list_last_checked_at: screened,
    threshold: screened,
    names_screened: screened,
    matches_raised: screened,
    error_code: screened,
    requested_by: screened,
    completed_at: screened,
    created_at: screened,
    updated_at: screened,
  },
  'assure.screening_match': {
    tenant_id: screened,
    id: screened,
    run_id: screened,
    party_id: screened,
    name_source: screened,
    officer_id: screened,
    subject_party_id: screened,
    screened_name: asPersonal(screened),
    list_id: screened,
    designation_id: screened,
    entry_kind: screened,
    entry_name: asPersonal(screened),
    regime: screened,
    designated_on: screened,
    dates_of_birth: asPersonal(screened),
    nationalities: asPersonal(screened),
    country: screened,
    similarity: screened,
    created_at: screened,
  },
  'assure.match_decision': {
    tenant_id: decided,
    id: decided,
    match_id: decided,
    outcome: decided,
    reason_code: decided,
    decided_by: decided,
    decided_at: decided,
  },
  'assure.checklist': {
    tenant_id: internal,
    id: internal,
    programme_id: internal,
    name: internal,
    current_version: internal,
    archived_at: internal,
    created_by: internal,
    updated_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  'assure.checklist_version': {
    tenant_id: internal,
    id: internal,
    checklist_id: internal,
    version: internal,
    name: internal,
    description: internal,
    items: internal,
    published_by: internal,
    created_at: internal,
  },
  'assure.checklist_response': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    checklist_id: internal,
    checklist_version_id: internal,
    answers: personal,
    saved_by: internal,
    completed_at: internal,
    created_at: internal,
    updated_at: internal,
  },
  // A file may name people, so its link is personal; it goes with the response.
  'assure.checklist_response_file': {
    tenant_id: internal,
    id: internal,
    response_id: internal,
    item_id: internal,
    file_id: personal,
    created_by: internal,
    created_at: internal,
  },
  'assure.monitoring_visit': {
    tenant_id: internal,
    id: internal,
    organisation_id: internal,
    application_id: internal,
    visited_on: internal,
    visit_type: internal,
    planned: internal,
    findings: personal,
    follow_ups: personal,
    checklist_version_id: internal,
    checklist_answers: personal,
    recorded_by: internal,
    updated_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  // That a person attended a visit is about them.
  'assure.visit_attendee': {
    tenant_id: internal,
    id: internal,
    visit_id: internal,
    person_id: personal,
    created_at: internal,
  },
  // The staff going, by membership: how the tenant arranges its own work.
  'assure.visit_member': {
    tenant_id: internal,
    id: internal,
    visit_id: internal,
    membership_id: internal,
    created_at: internal,
  },
  'assure.visit_evidence': {
    tenant_id: internal,
    id: internal,
    visit_id: internal,
    item_id: internal,
    file_id: personal,
    caption: personal,
    added_by: internal,
    created_at: internal,
  },
  // The rules a tenant's risk signals use, and its country list: configuration.
  'assure.risk_setting': {
    tenant_id: internal,
    id: internal,
    country_threshold: internal,
    country_action: internal,
    country_source: internal,
    size_percent: internal,
    size_action: internal,
    reports_shown: internal,
    check_valid_months: internal,
    check_warning_days: internal,
    updated_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  'assure.country_risk': {
    tenant_id: internal,
    id: internal,
    country_code: internal,
    score: internal,
    created_by: internal,
    created_at: internal,
  },
  // An organisation's figures and the rating a member gave it: no free text.
  'assure.organisation_income': {
    tenant_id: rated,
    id: rated,
    organisation_id: rated,
    income_minor: rated,
    currency: rated,
    year_end: rated,
    source: rated,
    entered_by: rated,
    created_at: rated,
  },
  'assure.organisation_rating': {
    tenant_id: rated,
    id: rated,
    organisation_id: rated,
    rating: rated,
    signals: rated,
    rated_by: rated,
    created_at: rated,
  },
  'assure.duplicate_flag': {
    tenant_id: internal,
    id: internal,
    party_id: internal,
    other_party_id: internal,
    signal: internal,
    dismiss_reason: internal,
    dismissed_by: internal,
    dismissed_at: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
} satisfies ClassificationRegistry;

/**
 * Each table's path to the party its rows are about (ADR 0027, ADR 0031).
 * An officer row reaches a person only once a member links it. Reference
 * lists, checklists and their versions are about no person, so have none.
 */
export const assureSubjects: SubjectPathRegistry = {
  'assure.sanctions_entry': {
    kind: 'unlinked',
    reason:
      'Published sanctions list entries, about people no tenant holds as parties, kept while their list version is current and 90 days after.',
  },
  'assure.lookup_snapshot': { kind: 'party', column: 'organisation_id' },
  'assure.lookup_officer': { kind: 'party', column: 'person_id' },
  'assure.screening_run': { kind: 'party', column: 'party_id' },
  'assure.screening_match': { kind: 'party', column: 'subject_party_id' },
  'assure.match_decision': { kind: 'join', column: 'match_id', table: 'assure.screening_match' },
  'assure.checklist_response': {
    kind: 'join',
    column: 'application_id',
    table: 'grants.application',
  },
  'assure.checklist_response_file': {
    kind: 'join',
    column: 'response_id',
    table: 'assure.checklist_response',
  },
  'assure.monitoring_visit': { kind: 'party', column: 'organisation_id' },
  'assure.visit_attendee': { kind: 'party', column: 'person_id' },
  'assure.visit_member': { kind: 'join', column: 'visit_id', table: 'assure.monitoring_visit' },
  'assure.visit_evidence': { kind: 'join', column: 'visit_id', table: 'assure.monitoring_visit' },
  'assure.duplicate_flag': { kind: 'parties', columns: ['party_id', 'other_party_id'] },
  'assure.organisation_income': { kind: 'party', column: 'organisation_id' },
  'assure.organisation_rating': { kind: 'party', column: 'organisation_id' },
};

const stored = ['hosting', 'backup'] as const;
const screenedPeople = ['applicant', 'applicant_contact', 'organisation_officer'] as const;

/** Checking an applicant before funding them. Each basis is a proposal for the solicitor. */
const dueDiligence = (dataSubjects: ProcessingEntry['dataSubjects']): ProcessingEntry => ({
  purpose: 'due_diligence',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects,
  dataCategories: dataSubjects.length > 0 ? ['identity', 'other'] : [],
});
/** Not making funds available to a designated person is a legal obligation. */
const screening = (dataSubjects: ProcessingEntry['dataSubjects']): ProcessingEntry => ({
  purpose: 'sanctions_screening',
  legalBasis: 'legal_obligation',
  processors: stored,
  dataSubjects,
  dataCategories: dataSubjects.length > 0 ? ['identity'] : [],
});
const monitoring: ProcessingEntry = {
  purpose: 'grant_monitoring',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects: ['applicant', 'applicant_contact'],
  dataCategories: ['identity', 'other'],
};

export const assureProcessing: ProcessingRegistry<typeof assure> = {
  'assure.reference_list': screening([]),
  'assure.sanctions_entry': screening(['listed_person']),
  'assure.register_entry': dueDiligence([]),
  'assure.lookup_snapshot': dueDiligence(['applicant']),
  'assure.lookup_officer': dueDiligence(['organisation_officer']),
  'assure.screening_run': screening(screenedPeople),
  'assure.screening_match': screening([...screenedPeople, 'listed_person']),
  'assure.match_decision': screening(screenedPeople),
  'assure.checklist': dueDiligence([]),
  'assure.checklist_version': dueDiligence([]),
  'assure.checklist_response': dueDiligence(['applicant', 'applicant_contact']),
  'assure.checklist_response_file': dueDiligence(['applicant', 'applicant_contact']),
  'assure.monitoring_visit': monitoring,
  'assure.visit_attendee': monitoring,
  'assure.visit_member': {
    ...monitoring,
    dataSubjects: ['staff_member'],
    dataCategories: ['other'],
  },
  'assure.visit_evidence': monitoring,
  'assure.duplicate_flag': dueDiligence(['applicant', 'applicant_contact']),
  'assure.risk_setting': dueDiligence([]),
  'assure.country_risk': dueDiligence([]),
  'assure.organisation_income': dueDiligence(['applicant']),
  'assure.organisation_rating': dueDiligence(['applicant']),
};
