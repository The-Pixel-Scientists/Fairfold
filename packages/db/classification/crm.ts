// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the crm schema (migrations 0063, 0109, 0129 and
// 0295, ADR 0016, ADR 0025, ADR 0062). crm holds party ids, never a copy of a party's name, email,
// address or identifier. Ids, codes, counts, hashes and times are internal.
// Staff's interaction summaries, import cells and external ids and URLs are
// personal. List and segment names and descriptions are configuration that
// must not name a person, as a tag's label is, and segment definitions hold
// field ids, operators and ids. Nothing is special category.
//
// Rows about a party are kept as long as the party, which is the tenant's
// lifetime; merge records too, as the audit trail of every merge, and
// duplicate dismissals, as staff's word on a pair. Import rows
// are kept at least 30 days after their job last changed, and import jobs at
// least 90 days, as the record of who imported what, once no row is left:
// tenant policies that app.apply_retention() applies (migration 0064), which
// an admin may lengthen but never shorten. A row that matched or created no
// party has no subject path, so the database caps the settings: rows at 90
// days, and jobs, which keep the uploaded file, at 366, the limit for data
// with no subject path. Erasure (crm.erase_subject, ADR 0027)
// anonymises in place: a summary becomes 'erased', an import row's cells
// become {}, and an external id becomes 'erased:<row id>' with its URL
// cleared. Ids, codes and times stay.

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
const personal: FieldClassification = {
  sensitivity: 'personal',
  retention: { kind: 'tenant_lifetime' },
};
const importRow: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_policy', policy: 'crm_import_rows', minimumDays: 30 },
};
const importJob: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_policy', policy: 'crm_import_jobs', minimumDays: 90 },
};

const key = { tenant_id: internal, id: internal } as const;
const times = { created_at: internal, updated_at: internal } as const;
const actors = { created_by: internal, updated_by: internal } as const;

export const crm = {
  'crm.list': {
    ...key,
    name: internal,
    description: internal,
    archived_at: internal,
    ...times,
    ...actors,
  },
  'crm.list_member': {
    ...key,
    list_id: internal,
    party_id: internal,
    added_by: internal,
    ...times,
  },
  'crm.segment': {
    ...key,
    name: internal,
    description: internal,
    definition: internal,
    version: internal,
    archived_at: internal,
    ...times,
    ...actors,
  },
  'crm.interaction': {
    ...key,
    party_id: internal,
    kind: internal,
    occurred_at: internal,
    source_module: internal,
    source_entity_type: internal,
    source_entity_id: internal,
    // Erasure: replaced by 'erased'.
    summary: personal,
    recorded_by: internal,
    logged_email_id: internal,
    ...times,
  },
  'crm.merge_record': {
    ...key,
    kind: internal,
    action: internal,
    loser_id: internal,
    survivor_id: internal,
    repointed_counts: internal,
    preview_hash: internal,
    loser_prior_status: internal,
    reverses_id: internal,
    merged_by: internal,
    merged_at: internal,
  },
  'crm.merge_record_row': {
    ...key,
    merge_record_id: internal,
    module: internal,
    table_name: internal,
    row_id: internal,
    change: internal,
  },
  'crm.import_job': {
    tenant_id: importJob,
    id: importJob,
    file_id: importJob,
    target_kind: importJob,
    header_row: importJob,
    column_mapping: importJob,
    source_id: importJob,
    choices: importJob,
    dates: importJob,
    state: importJob,
    row_count: importJob,
    valid_count: importJob,
    created_count: importJob,
    changed_count: importJob,
    linked_count: importJob,
    error_code: importJob,
    requested_by: importJob,
    confirmed_by: importJob,
    confirmed_at: importJob,
    completed_at: importJob,
    created_at: importJob,
    updated_at: importJob,
  },
  'crm.import_row': {
    tenant_id: importRow,
    id: importRow,
    job_id: importRow,
    row_number: importRow,
    // Erasure: emptied to {}.
    cells: { ...importRow, sensitivity: 'personal' },
    errors: importRow,
    duplicate_party_id: importRow,
    created_party_id: importRow,
    matched_party_id: importRow,
    changed_fields: importRow,
    // A digest of the matched record's values. Erasure: set to null.
    compared: { ...importRow, sensitivity: 'personal' },
    outcome: importRow,
    created_at: importRow,
    updated_at: importRow,
  },
  // Party ids and a code: nothing for erasure to clear.
  'crm.duplicate_dismissal': {
    ...key,
    kind: internal,
    party_id: internal,
    other_party_id: internal,
    reason: internal,
    ...times,
    ...actors,
  },
  'crm.external_reference': {
    ...key,
    party_id: internal,
    system: internal,
    source_id: internal,
    // Erasure: replaced by 'erased:<row id>', and the URL cleared.
    external_id: personal,
    url: personal,
    added_by: internal,
    ...times,
  },
  // Migration 0295 (#212, ADR 0062): emails logged against records.
  'crm.mail_log_address': {
    ...key,
    token: internal,
    enabled: internal,
    ...times,
    ...actors,
  },
  'crm.mail_inbox': {
    ...key,
    received_at: internal,
    request_id: internal,
    // Held only until the mail log job reads it, minutes later, then wiped.
    message: {
      sensitivity: 'personal',
      retention: { kind: 'fixed', days: 1, from: 'received_at' },
    },
    status: internal,
    problem: internal,
    logged_email_id: internal,
    finished_at: internal,
  },
  'crm.logged_email': {
    ...key,
    // Erasure of any party it is about: written values cleared, 'erased' where required.
    message_id: personal,
    logged_by: internal,
    source: internal,
    direction: internal,
    subject: personal,
    sent_at: internal,
    from_name: personal,
    from_address: personal,
    to_addresses: personal,
    cc_addresses: personal,
    body: personal,
    body_cut: internal,
    grants_changed_at: internal,
    erased_at: internal,
    created_at: internal,
  },
  'crm.logged_email_party': {
    ...key,
    email_id: internal,
    party_id: internal,
    role: internal,
  },
  'crm.logged_email_record': {
    ...key,
    email_id: internal,
    entity_type: internal,
    entity_id: internal,
    matched_by: internal,
    added_by: internal,
    added_at: internal,
  },
  'crm.logged_email_file': {
    ...key,
    email_id: internal,
    position: internal,
    // An attachment's own name; the file is erased with the email's parties.
    name: personal,
    file_id: internal,
    refusal: internal,
  },
  'crm.relationship_kind': {
    ...key,
    label: internal,
    from_kind: internal,
    archived_at: internal,
    ...times,
    ...actors,
  },
  'crm.organisation_task': {
    tenant_id: internal,
    id: internal,
    task_id: internal,
    organisation_id: internal,
  },
  'crm.relationship': {
    ...key,
    kind: internal,
    custom_kind_id: internal,
    from_party_id: internal,
    from_kind: internal,
    to_party_id: internal,
    to_kind: internal,
    starts_on: internal,
    ends_on: internal,
    ...times,
    ...actors,
  },
} satisfies ClassificationRegistry;

/**
 * Each table's path to the party its rows are about (ADR 0027). Lists,
 * segments and import jobs are about no person, so have none.
 */
export const crmSubjects: SubjectPathRegistry = {
  'crm.list_member': { kind: 'party', column: 'party_id' },
  'crm.interaction': { kind: 'party', column: 'party_id' },
  'crm.merge_record': { kind: 'parties', columns: ['loser_id', 'survivor_id'] },
  'crm.merge_record_row': { kind: 'join', column: 'merge_record_id', table: 'crm.merge_record' },
  'crm.import_row': {
    kind: 'parties',
    columns: ['created_party_id', 'duplicate_party_id', 'matched_party_id'],
  },
  'crm.duplicate_dismissal': { kind: 'parties', columns: ['party_id', 'other_party_id'] },
  'crm.external_reference': { kind: 'party', column: 'party_id' },
  'crm.mail_log_address': { kind: 'none', reason: "The funder's own logging address." },
  'crm.mail_inbox': {
    kind: 'none',
    reason:
      'A raw message, held only until the mail log job reads it minutes later and then wiped; what it logs is reached through crm.logged_email_party.',
  },
  'crm.logged_email': {
    kind: 'none',
    reason:
      'An email is about every party in crm.logged_email_party, which subject access and erasure follow to it.',
  },
  'crm.logged_email_party': { kind: 'party', column: 'party_id' },
  'crm.logged_email_record': {
    kind: 'none',
    reason: 'Links a logged email to a grant; ids only.',
  },
  'crm.logged_email_file': {
    kind: 'none',
    reason:
      'An attachment of a logged email, which subject access and erasure reach through crm.logged_email_party.',
  },
  'crm.relationship': { kind: 'parties', columns: ['from_party_id', 'to_party_id'] },
  'crm.organisation_task': { kind: 'party', column: 'organisation_id' },
};

const stored = ['hosting', 'backup'] as const;
const parties = ['applicant', 'applicant_contact'] as const;

const records = (
  dataSubjects: ProcessingEntry['dataSubjects'],
  dataCategories: ProcessingEntry['dataCategories'],
): ProcessingEntry => ({
  purpose: 'party_records',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects,
  dataCategories,
});

export const crmProcessing: ProcessingRegistry<typeof crm> = {
  'crm.list': records([], []),
  'crm.list_member': records(parties, ['other']),
  'crm.segment': records([], []),
  'crm.interaction': records(parties, ['other']),
  'crm.merge_record': records(parties, ['other']),
  'crm.merge_record_row': records(parties, ['other']),
  'crm.import_job': records([], []),
  'crm.import_row': records(parties, ['identity', 'contact']),
  'crm.duplicate_dismissal': records(parties, ['other']),
  'crm.external_reference': records(parties, ['online_identifiers']),
  'crm.mail_log_address': records([], []),
  'crm.mail_inbox': records(parties, ['identity', 'contact', 'other']),
  'crm.logged_email': records(parties, ['identity', 'contact', 'other']),
  'crm.logged_email_party': records(parties, ['other']),
  'crm.logged_email_record': records([], []),
  'crm.logged_email_file': records(parties, ['other']),
  'crm.relationship_kind': records([], []),
  'crm.relationship': records(parties, ['other']),
  'crm.organisation_task': records(parties, ['other']),
};
