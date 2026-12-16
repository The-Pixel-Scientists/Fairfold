// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the grants schema. A programme's title and
// summary, and a round's title, dates and award range, are public:
// applicants see them. The rest of the set-up (descriptions, budgets, late
// policies, stages, rubrics, email templates, application forms and which
// form version a round uses for monitoring) is internal, as are ids,
// statuses and actors. An application's answers are classified field by
// field from the form version it pinned (ADR 0027); the
// column itself is special category, the most any answer can be, so a
// reader that does not know per-field columns leaves it out. Its links to
// people and organisations are internal ids, as are its
// statuses, times, late flag, eligibility outcomes and file links (ADR
// 0047). Reviewer pools, assignments, conflict declarations and scores are
// internal, but for a score's comment, which is personal: a reviewer's
// words about an applicant. Decisions (outcome, amount and dates included,
// since a tenant publishes awards through 360Giving by its own choice) and
// their emails' links, statuses and error codes are internal; the
// publisher's 360Giving details are public. Everything is kept while the
// tenant is a customer: applications, scores and sent emails refer to the
// set-up, an email row as long as its decision, since it records who was
// told what and when (ADR 0020), and erasure anonymises a person in place
// (ADR 0017). A reasonable adjustment is kept with the round it concerns;
// its reason codes are special category, since a code such as access_needs
// can reveal health. An equality monitoring response's answers and consent
// (ADR 0032) are special category, and the row is deleted when consent is
// withdrawn. For now it is otherwise kept as long as its application:
// S11-102's retention functions will enforce the tenant policy
// grants.monitoring (24 months from the round's close for monitoring) once
// that policy has a target.

import type {
  ClassificationRegistry,
  FieldClassification,
  ProcessingEntry,
  ProcessingRegistry,
  SubjectPathRegistry,
} from '../classification.ts';

const internal: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_lifetime' },
};
const shown: FieldClassification = {
  sensitivity: 'public',
  retention: { kind: 'tenant_lifetime' },
};
const personal: FieldClassification = {
  sensitivity: 'personal',
  retention: { kind: 'tenant_lifetime' },
};
const special: FieldClassification = {
  sensitivity: 'special_category',
  retention: { kind: 'tenant_lifetime' },
};

const keyAndActors = {
  tenant_id: internal,
  id: internal,
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const grants = {
  'grants.programme': {
    ...keyAndActors,
    title: shown,
    summary: shown,
    description: internal,
    status: internal,
    kind: internal,
  },
  'grants.round': {
    ...keyAndActors,
    programme_id: internal,
    title: shown,
    opens_at: shown,
    closes_at: shown,
    timezone: shown,
    budget_minor: internal,
    award_min_minor: shown,
    award_max_minor: shown,
    currency: shown,
    late_policy: internal,
    monitoring_form_version_id: internal,
    report_due_soon_days: internal,
    report_escalate_after_days: internal,
    report_form: internal,
    budget_request: internal,
    countries_request: internal,
  },
  'grants.stage': {
    ...keyAndActors,
    round_id: internal,
    name: internal,
    position: internal,
    review_kind: internal,
    reviews_due_on: internal,
  },
  'grants.rubric_criterion': {
    ...keyAndActors,
    stage_id: internal,
    label: internal,
    guidance: internal,
    weight: internal,
    scale_min: internal,
    scale_max: internal,
    position: internal,
  },
  'grants.review_question': {
    ...keyAndActors,
    stage_id: internal,
    label: internal,
    guidance: internal,
    required: internal,
    position: internal,
  },
  'grants.review_kind': {
    tenant_id: internal,
    id: internal,
    key: internal,
    name: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'grants.email_template_version': {
    tenant_id: internal,
    id: internal,
    programme_id: internal,
    outcome: internal,
    version: internal,
    subject: internal,
    body: internal,
    // Service or marketing email (ADR 0033), kept with its version.
    purpose: internal,
    created_at: internal,
    created_by: internal,
  },
  'grants.form_version': {
    ...keyAndActors,
    round_id: internal,
    version: internal,
    status: internal,
    definition: internal,
    published_at: internal,
    published_by: internal,
  },
  'grants.application': {
    ...keyAndActors,
    round_id: internal,
    form_version_id: internal,
    applicant_person_id: internal,
    organisation_id: internal,
    status: internal,
    answers: {
      sensitivity: 'special_category',
      retention: { kind: 'tenant_lifetime' },
      perField: {
        versionColumn: 'form_version_id',
        definition: { table: 'grants.form_version', column: 'definition' },
      },
    },
    answers_version: internal,
    stage_id: internal,
    submitted_at: internal,
    submitted_late: internal,
    withdrawn_at: internal,
    organisation_snapshot_id: internal,
    submission_route: internal,
    submitted_by: internal,
    // Values of the funder's own fields on the grant (migration 0261): facts about it, never a person.
    custom: internal,
    external_reference: internal,
    applicant_kind: internal,
    host_organisation_id: internal,
  },
  'grants.adjustment': {
    tenant_id: internal,
    id: internal,
    round_id: internal,
    organisation_id: internal,
    application_id: internal,
    kind: internal,
    closes_at: internal,
    reason_code: special,
    granted_by: internal,
    granted_at: internal,
    revoked_by: internal,
    revoked_at: internal,
    revoke_reason_code: special,
  },
  'grants.monitoring_response': {
    tenant_id: internal,
    id: internal,
    round_id: internal,
    application_id: internal,
    form_version_id: internal,
    answers: special,
    consent_given_at: special,
    privacy_notice_version: special,
    created_at: internal,
  },
  'grants.eligibility_result': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    form_version_id: internal,
    outcome: internal,
    stopping_field_id: internal,
    checked_at: internal,
    checked_by: internal,
  },
  'grants.stage_transition': {
    tenant_id: internal,
    id: internal,
    round_id: internal,
    application_id: internal,
    from_stage_id: internal,
    to_stage_id: internal,
    moved_at: internal,
    moved_by: internal,
  },
  'grants.application_file': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    file_id: internal,
    field_id: internal,
    created_by: internal,
    created_at: internal,
  },
  'grants.reviewer': {
    tenant_id: internal,
    id: internal,
    round_id: internal,
    membership_id: internal,
    added_at: internal,
    added_by: internal,
  },
  'grants.assignment': {
    ...keyAndActors,
    round_id: internal,
    application_id: internal,
    reviewer_membership_id: internal,
    stage_id: internal,
    status: internal,
    submitted_at: internal,
  },
  'grants.conflict_declaration': {
    tenant_id: internal,
    id: internal,
    assignment_id: internal,
    declared_at: internal,
    declared_by: internal,
  },
  'grants.score': {
    ...keyAndActors,
    assignment_id: internal,
    stage_id: internal,
    criterion_id: internal,
    score: internal,
    comment: personal,
  },
  'grants.review_answer': {
    ...keyAndActors,
    assignment_id: internal,
    stage_id: internal,
    question_id: internal,
    answer: personal,
  },
  'grants.decision': {
    ...keyAndActors,
    application_id: internal,
    outcome: internal,
    amount_minor: internal,
    currency: internal,
    recorded_at: internal,
    recorded_by: internal,
    released_at: internal,
    released_by: internal,
  },
  'grants.decision_email': {
    ...keyAndActors,
    decision_id: internal,
    recipient_person_id: internal,
    template_version_id: internal,
    status: internal,
    error_code: internal,
    attempts: internal,
    last_attempt_at: internal,
    sent_at: internal,
  },
  'grants.publisher_setting': {
    ...keyAndActors,
    funder_identifier: shown,
    funder_name: shown,
    identifier_prefix: shown,
  },
  // Join tables between an application and its platform notes and thread
  // (ADR 0030): ids and times, kept with the application.
  'grants.application_note': {
    tenant_id: internal,
    id: internal,
    note_id: internal,
    application_id: internal,
    created_at: internal,
  },
  'grants.application_message': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    thread_id: internal,
    created_at: internal,
  },
  // An outbox row for telling an applicant about a message, kept as long as a
  // decision email. The recipient is cleared on erasure (ADR 0027).
  'grants.message_notification': {
    tenant_id: internal,
    id: internal,
    message_id: internal,
    recipient_person_id: personal,
    template_version_id: internal,
    status: internal,
    error_code: internal,
    sent_at: internal,
    created_at: internal,
  },
  // Triage (0059): ids, membership ids, colour tokens, flags and times. An
  // owner and an applied label are kept as long as their application. The
  // label set and saved views are tenant configuration, kept while the tenant
  // is a customer; their names must not name applicants. A view's filter
  // holds the submissions list's ids, enums and flags, never free text. Label
  // names, view names and stored filters never go in an audit value.
  // S11-102's retention functions enforce these rules.
  'grants.application_owner': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    membership_id: internal,
    assigned_by: internal,
    assigned_at: internal,
  },
  'grants.label': {
    ...keyAndActors,
    name: internal,
    colour: internal,
    archived: internal,
  },
  'grants.application_label': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    label_id: internal,
    added_by: internal,
    added_at: internal,
  },
  'grants.saved_view': {
    ...keyAndActors,
    name: internal,
    filter: internal,
    sort: internal,
    columns: internal,
  },
  // Reminders (0060, 0061, 0068 and 0198): ids, switches, whole days, versions, kinds,
  // statuses, codes and times, all of which may be audit values. A round's
  // setting is configuration about no subject, kept with its round. An outbox
  // row holds no address or text; it is kept as long as the application or
  // assignment it concerns, like a decision email (ADR 0020), and erasure
  // clears its recipient (ADR 0027). S11-102's retention functions enforce
  // these rules.
  'grants.reminder_setting': {
    ...keyAndActors,
    round_id: internal,
    draft_enabled: internal,
    draft_days_before_1: internal,
    draft_days_before_2: internal,
    draft_days_before_3: internal,
    draft_template_version_id: internal,
    draft_template_kind: internal,
    review_enabled: internal,
    review_overdue_after_days: internal,
    review_repeat_every_days: internal,
    review_template_version_id: internal,
    review_template_kind: internal,
    report_enabled: internal,
    report_repeat_every_days: internal,
    report_template_version_id: internal,
    report_template_kind: internal,
    escalation_enabled: internal,
    escalation_template_version_id: internal,
    escalation_template_kind: internal,
    open_enabled: internal,
    open_template_version_id: internal,
    open_template_kind: internal,
    version: internal,
  },
  'grants.reminder_email': {
    tenant_id: internal,
    id: internal,
    kind: internal,
    application_id: internal,
    assignment_id: internal,
    progress_report_id: internal,
    recipient_person_id: internal,
    template_version_id: internal,
    occurrence: internal,
    status: internal,
    outcome_code: internal,
    attempts: internal,
    last_attempt_at: internal,
    sent_at: internal,
    created_at: internal,
  },
  'grants.budget_line': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    category: internal,
    year: internal,
    quarter: internal,
    planned_minor: internal,
    contracted_minor: internal,
    actual_minor: internal,
    position: internal,
    created_at: internal,
    created_by: internal,
  },
  'grants.application_country': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    role: internal,
    country_code: internal,
    position: internal,
    created_at: internal,
    created_by: internal,
  },
  'grants.payment': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    due_on: internal,
    amount_minor: internal,
    basis: internal,
    condition: internal,
    paid_on: internal,
    position: internal,
    created_at: internal,
    created_by: internal,
    requested_at: internal,
    requested_by: internal,
  },
  // The reason a report was sent back is a message (app.message), as a report's
  // text was before report forms (migration 0231). Its answers are the
  // grantee's, classified as the most any answer can be, as an application's are.
  'grants.progress_report': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    title: internal,
    due_on: internal,
    state: internal,
    submitted_at: internal,
    submitted_message_id: internal,
    reviewed_at: internal,
    reviewed_by: internal,
    reminders: internal,
    reminded_at: internal,
    created_at: internal,
    created_by: internal,
    definition: internal,
    answers: special,
    answers_saved_at: internal,
  },
  // The funder's own terms; the grantee who accepted is the application's applicant.
  'grants.agreement': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    terms: internal,
    state: internal,
    offered_at: internal,
    offered_by: internal,
    accepted_at: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'grants.award_condition': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    title: internal,
    payment_id: internal,
    report_id: internal,
    state: internal,
    decided_at: internal,
    decided_by: internal,
    position: internal,
    created_at: internal,
    created_by: internal,
  },
  // A variation's reason is staff's account of the change to the award, written as configuration is.
  'grants.variation': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    reason: internal,
    award_before_minor: internal,
    award_after_minor: internal,
    payments: internal,
    status: internal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    settled_at: internal,
    settled_by: internal,
    created_at: internal,
    created_by: internal,
  },
  'grants.closeout': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    award_minor: internal,
    paid_minor: internal,
    released_minor: internal,
    underspend_minor: internal,
    note: internal,
    closed_at: internal,
    closed_by: internal,
  },
  'grants.spend_report': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    period_end: internal,
    actual_minor: internal,
    committed_minor: internal,
    lines: internal,
    reported_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  // Lifecycle (0260): a grant's statuses and the staff roles on it over time.
  // Keys, ids and dates only; status and role names are the funder's wording.
  'grants.grant_status': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    status: internal,
    effective_on: internal,
    recorded_by: internal,
    created_at: internal,
  },
  'grants.grant_role': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    role: internal,
    membership_id: internal,
    starts_on: internal,
    ends_on: internal,
    created_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  // The risk register (0280): staff's own record of the risks on an
  // application or grant, written as configuration is, about the work and
  // not about a person.
  'grants.risk': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    category: internal,
    title: internal,
    description: internal,
    owner_id: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  'grants.risk_review': {
    tenant_id: internal,
    id: internal,
    risk_id: internal,
    likelihood: internal,
    impact: internal,
    status: internal,
    mitigation: internal,
    review_on: internal,
    reviewed_by: internal,
    created_at: internal,
  },
  // Audit samples (0282): a draw's rules, seed and pool size are the
  // funder's own configuration; an audit's outcome and note are staff's
  // record of the work, as a variation's reason is.
  'grants.audit_sample': {
    tenant_id: internal,
    id: internal,
    title: internal,
    rules: internal,
    method: internal,
    seed: internal,
    requested: internal,
    population: internal,
    drawn_by: internal,
    created_at: internal,
  },
  'grants.audit_sample_grant': {
    tenant_id: internal,
    id: internal,
    sample_id: internal,
    application_id: internal,
    position: internal,
    outcome: internal,
    note: internal,
    recorded_by: internal,
    recorded_at: internal,
  },
  // Partners (0283): which organisations and people work on an
  // application besides the lead, by key. The note is staff's record of the
  // partnership, as a variation's reason is.
  'grants.application_partner': {
    tenant_id: internal,
    id: internal,
    application_id: internal,
    organisation_id: internal,
    person_id: internal,
    role: internal,
    share_minor: internal,
    note: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  // A programme's case (#208): the funder's own planning, about no person.
  'grants.programme_case': {
    tenant_id: internal,
    id: internal,
    programme_id: internal,
    activity: internal,
    need: internal,
    strategic_fit: internal,
    outcomes: internal,
    indicators: internal,
    risks: internal,
    sponsor_id: internal,
    budget_holder_id: internal,
    budget_minor: internal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    board_decision_id: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  // Who may enter a round (#194): the funder's own set-up.
  'grants.round_entry': {
    tenant_id: internal,
    id: internal,
    round_id: internal,
    access: internal,
    interest_round_id: internal,
    reapply_after_months: internal,
    applicants: internal,
    host: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  'grants.round_invitation': {
    tenant_id: internal,
    id: internal,
    round_id: internal,
    organisation_id: internal,
    note: internal,
    invited_by: internal,
    invited_at: internal,
    revoked_by: internal,
    revoked_at: internal,
  },
  // Linked documents and historic files (migration 0289): addresses in the
  // funder's own store, the hosts it allows, and files loaded from an earlier
  // system against a grant or organisation. Labels and file names are the
  // funder's filing, internal like an application file's name.
  'grants.document_host': {
    tenant_id: internal,
    id: internal,
    host: internal,
    created_by: internal,
    created_at: internal,
  },
  'grants.document_link': {
    tenant_id: internal,
    id: internal,
    programme_id: internal,
    application_id: internal,
    organisation_id: internal,
    url: internal,
    host: internal,
    label: internal,
    created_by: internal,
    created_at: internal,
  },
  'grants.historic_import': {
    tenant_id: internal,
    id: internal,
    title: internal,
    match_on: internal,
    created_by: internal,
    created_at: internal,
  },
  'grants.historic_file': {
    tenant_id: internal,
    id: internal,
    import_id: internal,
    row_number: internal,
    file_name: internal,
    reference: internal,
    label: internal,
    document_on: internal,
    application_id: internal,
    organisation_id: internal,
    state: internal,
    file_id: internal,
    refusal: internal,
    stored_by: internal,
    stored_at: internal,
    created_at: internal,
  },
  // Grants history from another system (#215, migration 0292). An import keeps
  // its mapping (the file's column headings and outcome values, the funder's
  // own filing) and, per row, its number, source reference and problem codes:
  // never a cell of the file. A historic payment is the funder's record of
  // paying the organisation's grant.
  'grants.history_import': {
    tenant_id: internal,
    id: internal,
    title: internal,
    kind: internal,
    programme_id: internal,
    mapping: internal,
    row_count: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  'grants.history_form': {
    tenant_id: internal,
    id: internal,
    import_id: internal,
    round_id: internal,
    form_version_id: internal,
    created_at: internal,
  },
  'grants.history_row': {
    tenant_id: internal,
    id: internal,
    import_id: internal,
    row_number: internal,
    reference: internal,
    state: internal,
    problems: internal,
    application_id: internal,
    payment_id: internal,
    checked_at: internal,
    loaded_at: internal,
    created_at: internal,
  },
  'grants.history_payment': {
    tenant_id: internal,
    id: internal,
    import_id: internal,
    application_id: internal,
    reference: internal,
    paid_on: internal,
    amount_minor: internal,
    currency: internal,
    created_by: internal,
    created_at: internal,
  },
} satisfies ClassificationRegistry;

const throughApplication = {
  kind: 'join',
  column: 'application_id',
  table: 'grants.application',
} as const;

/**
 * Each table's path to the party its rows are about (ADR 0027): an
 * application's applicant, reached from the records about the application,
 * and a decision email's recipient.
 */
export const grantsSubjects: SubjectPathRegistry = {
  'grants.application': { kind: 'party', column: 'applicant_person_id' },
  'grants.adjustment': { kind: 'party', column: 'organisation_id' },
  'grants.monitoring_response': throughApplication,
  'grants.eligibility_result': throughApplication,
  'grants.stage_transition': throughApplication,
  'grants.application_file': throughApplication,
  'grants.assignment': throughApplication,
  'grants.score': { kind: 'join', column: 'assignment_id', table: 'grants.assignment' },
  'grants.review_answer': { kind: 'join', column: 'assignment_id', table: 'grants.assignment' },
  'grants.decision': throughApplication,
  'grants.decision_email': { kind: 'party', column: 'recipient_person_id' },
  'grants.application_note': throughApplication,
  'grants.application_message': throughApplication,
  'grants.message_notification': { kind: 'party', column: 'recipient_person_id' },
  'grants.application_owner': throughApplication,
  'grants.application_label': throughApplication,
  'grants.reminder_email': { kind: 'party', column: 'recipient_person_id' },
  'grants.budget_line': throughApplication,
  'grants.application_country': throughApplication,
  'grants.payment': throughApplication,
  'grants.progress_report': throughApplication,
  'grants.agreement': throughApplication,
  'grants.award_condition': throughApplication,
  'grants.variation': throughApplication,
  'grants.closeout': throughApplication,
  'grants.spend_report': throughApplication,
  'grants.grant_status': throughApplication,
  'grants.grant_role': throughApplication,
  // grants.label, grants.saved_view and grants.reminder_setting are
  'grants.risk': throughApplication,
  'grants.risk_review': { kind: 'join', column: 'risk_id', table: 'grants.risk' },
  'grants.audit_sample_grant': throughApplication,
  'grants.application_partner': { kind: 'party', column: 'person_id' },
  'grants.round_invitation': { kind: 'party', column: 'organisation_id' },
  'grants.document_link': { kind: 'party', column: 'organisation_id' },
  'grants.historic_file': { kind: 'party', column: 'organisation_id' },
  'grants.history_row': throughApplication,
  'grants.history_payment': throughApplication,
  // grants.history_import and grants.history_form are configuration.
  // grants.document_host and grants.historic_import are configuration too.
  // grants.label, grants.saved_view, grants.reminder_setting,
  // grants.audit_sample, grants.programme_case and grants.round_entry are
  // configuration, about no subject.
};

const stored = ['hosting', 'backup'] as const;

/** A programme's set-up, holding no person's data. */
const setUp: ProcessingEntry = {
  purpose: 'programme_administration',
  legalBasis: 'contract',
  processors: stored,
  dataSubjects: [],
  dataCategories: [],
};
const application = (
  purpose: ProcessingEntry['purpose'],
  legalBasis: ProcessingEntry['legalBasis'],
  dataSubjects: ProcessingEntry['dataSubjects'] = ['applicant'],
): ProcessingEntry => ({
  purpose,
  legalBasis,
  processors: stored,
  dataSubjects,
  dataCategories: ['other'],
});
const reviewerSetUp: ProcessingEntry = { ...setUp, purpose: 'assessment' };
/** The release email carries the outcome and any award to the mail provider. */
const emailedDecision: ProcessingEntry = {
  ...application('decisions', 'contract'),
  processors: [...stored, 'email'],
};

export const grantsProcessing: ProcessingRegistry<typeof grants> = {
  'grants.programme': setUp,
  'grants.programme_case': setUp,
  'grants.round_entry': setUp,
  'grants.round_invitation': setUp,
  'grants.document_host': setUp,
  'grants.document_link': setUp,
  'grants.historic_import': setUp,
  'grants.historic_file': setUp,
  'grants.history_import': setUp,
  'grants.history_form': setUp,
  'grants.history_row': setUp,
  'grants.history_payment': application('decisions', 'contract'),
  'grants.round': setUp,
  'grants.stage': setUp,
  'grants.rubric_criterion': setUp,
  'grants.review_question': setUp,
  'grants.review_kind': setUp,
  'grants.email_template_version': setUp,
  'grants.form_version': setUp,
  // Answers are classified per field with a special category ceiling. Special
  // category answers are given under explicit consent, as for monitoring
  // (ADR 0032).
  'grants.application': {
    purpose: 'grant_applications',
    legalBasis: 'contract',
    article9Condition: 'explicit_consent',
    processors: stored,
    dataSubjects: ['applicant', 'applicant_contact'],
    dataCategories: ['identity', 'contact', 'other'],
  },
  // A reasonable adjustment is a duty under the Equality Act 2010, not
  // something a person consents to.
  'grants.adjustment': {
    ...application('grant_applications', 'legal_obligation', ['applicant', 'applicant_contact']),
    article9Condition: 'substantial_public_interest',
  },
  // Explicit consent, as ADR 0032 decides.
  'grants.monitoring_response': {
    ...application('grant_applications', 'consent'),
    article9Condition: 'explicit_consent',
  },
  'grants.eligibility_result': application('assessment', 'contract'),
  'grants.stage_transition': application('assessment', 'contract'),
  'grants.application_file': application('grant_applications', 'contract'),
  'grants.reviewer': reviewerSetUp,
  'grants.assignment': application('assessment', 'legitimate_interests', ['applicant', 'reviewer']),
  'grants.conflict_declaration': reviewerSetUp,
  'grants.score': application('assessment', 'legitimate_interests', ['applicant', 'reviewer']),
  'grants.review_answer': application('assessment', 'legitimate_interests', [
    'applicant',
    'reviewer',
  ]),
  'grants.decision': emailedDecision,
  'grants.decision_email': emailedDecision,
  'grants.publisher_setting': setUp,
  'grants.application_note': application('grant_applications', 'contract', ['applicant']),
  'grants.application_message': application('grant_applications', 'contract'),
  // The notification names the message's thread to the mail provider.
  'grants.message_notification': {
    ...application('grant_applications', 'contract'),
    processors: [...stored, 'email'],
  },
  'grants.application_owner': application('assessment', 'contract'),
  'grants.label': setUp,
  'grants.application_label': application('assessment', 'contract'),
  'grants.saved_view': setUp,
  'grants.reminder_setting': setUp,
  'grants.budget_line': application('grant_monitoring', 'contract'),
  'grants.application_country': application('grant_monitoring', 'contract'),
  'grants.payment': application('decisions', 'contract'),
  // A report's answers may hold special category data, under the same
  // explicit consent as an application's, whose form asks for it.
  'grants.progress_report': {
    ...application('grant_monitoring', 'contract'),
    article9Condition: 'explicit_consent',
  },
  'grants.agreement': application('decisions', 'contract'),
  'grants.award_condition': application('decisions', 'contract'),
  'grants.variation': application('decisions', 'contract'),
  'grants.closeout': application('grant_monitoring', 'contract'),
  'grants.spend_report': application('grant_monitoring', 'contract'),
  'grants.grant_status': application('grant_monitoring', 'contract'),
  'grants.grant_role': application('grant_monitoring', 'contract'),
  'grants.risk': application('grant_monitoring', 'legitimate_interests'),
  'grants.risk_review': application('grant_monitoring', 'legitimate_interests'),
  'grants.audit_sample': setUp,
  'grants.audit_sample_grant': application('grant_monitoring', 'legitimate_interests'),
  'grants.application_partner': application('grant_applications', 'legitimate_interests', [
    'applicant',
    'applicant_contact',
  ]),
  // The reminder names its draft or review to the mail provider.
  'grants.reminder_email': {
    ...application('grant_applications', 'legitimate_interests', ['applicant', 'reviewer']),
    processors: [...stored, 'email'],
  },
};
