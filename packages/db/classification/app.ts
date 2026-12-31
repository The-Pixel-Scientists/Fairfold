// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the app schema. Ids, statuses and settings are
// internal; a tenant's slug, name and theme are public, since its public
// pages show them (ADR 0019). A membership's user_id links the tenant to a
// person's account, so it is personal, like party.person.user_id (ADR 0017).
// Audit events hold ids, codes and public or internal values only (ADR 0003,
// D12), and are kept under the tenant's audit rule, at least 12 months; the
// party an event is about is internal under the same rule (ADR 0027).
// Workflow definitions last as long as the tenant, since requests pin them;
// approval requests and decisions are audit evidence of ids, codes, counts
// and times, kept under the audit rule (ADR 0038).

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
const publicField: FieldClassification = {
  sensitivity: 'public',
  retention: { kind: 'tenant_lifetime' },
};
const personal: FieldClassification = {
  sensitivity: 'personal',
  retention: { kind: 'tenant_lifetime' },
};
const invitation: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 90, from: 'expires_at' },
};
const idempotencyKey: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 2, from: 'created_at' },
};
const requestLimit: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 1, from: 'window_start' },
};
const jobRequest: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 7, from: 'completed_at' },
};
const audit: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'tenant_policy', policy: 'audit', minimumDays: 365 },
};
/** 90 days from the event, a platform rule no tenant setting changes (ADR 0034). */
const eventOutbox: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 90, from: 'occurred_at' },
};
/** 7 years, the longest off-site tier (ADR 0011), never under a tenant's policy. */
const erasureLedger: FieldClassification = {
  sensitivity: 'internal',
  retention: { kind: 'fixed', days: 2557, from: 'erased_at' },
};

/**
 * Columns whose values are structured (json, jsonb, bytea) or free text. An
 * audit event records a change to one by its field id alone, whatever its
 * sensitivity (D12). The other schemas' maps have no such marker yet (S11-84).
 */
export const notKept: ReadonlySet<string> = new Set([
  'app.tenant.wording',
  'app.tenant.default_stages',
  'app.tenant.navigation',
  'app.tenant.custom_fields',
  'app.tenant.consent_purposes',
  'app.tenant_theme.logo',
  'app.tenant_theme.tokens',
  'app.portal_css.css',
  'app.portal_css.draft',
  'app.config_version.diff',
  'app.file.sha256',
  'app.invitation.token_hash',
  'app.calendar_feed.token_hash',
  'app.idempotency_key.request_hash',
  'app.request_limit.key_hash',
  'app.audit_event.changes',
  'app.earlier_value.value',
  'app.job_request.filters',
  'app.event_outbox.payload',
  'app.subject_key.wrapped_key',
  'app.note.body',
  'app.message.body',
  'app.message_thread.subject',
  'app.tag.label',
  'app.workflow_definition_version.document',
  'app.approval_request.authority',
  'app.import_matching.columns',
  'app.import_matching.choices',
  'app.team.name',
  'app.break_glass.reason_text_ciphertext',
  'app.document_template_version.title',
  'app.document_template_version.merge_fields',
  'app.document_template_version.body',
  'app.signature_connection.account_id',
  'app.signature_connection.api_token',
  'app.signature_connection.callback_reference_hash',
  'app.signature_request.provider_reference',
  'app.signature_request.sent_sha256',
  'app.question_bank.question',
  'app.warehouse_version.row_hash',
  'app.warehouse_version.row_values',
  'app.warehouse_feed.target',
  'app.warehouse_source.figures',
  'app.warehouse_read.left_out',
  'app.warehouse_figure.figures',
  'app.warehouse_feed.sealed_credential',
]);

export const app = {
  'app.tenant': {
    id: internal,
    slug: publicField,
    name: publicField,
    status: internal,
    timezone: internal,
    fiscal_year_start_month: internal,
    created_at: internal,
    updated_at: internal,
    // The tenant's own words for roles, statuses and the like, shown to its applicants too.
    wording: publicField,
    default_stages: internal,
    // How the tenant groups its console menu: section names and where each page sits.
    navigation: internal,
    // The fields the tenant defines for its organisations and grants: names, types and choices.
    custom_fields: internal,
    // What people can agree to be contacted about: names and descriptions people see in the portal.
    consent_purposes: publicField,
    // The currency totals are given in, and those the funder awards in (#144).
    base_currency: internal,
    award_currencies: internal,
    // Bank holidays and other days the funder is closed, which working-day deadlines skip.
    days_off: internal,
    // The country whose number and date formats the tenant uses, seen on its public pages.
    formats: publicField,
  },
  'app.membership': {
    tenant_id: internal,
    id: internal,
    user_id: personal,
    roles: internal,
    status: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
    // The member's own choice of number and date formats.
    formats: internal,
  },
  'app.tenant_module': {
    tenant_id: internal,
    id: internal,
    module: internal,
    enabled: internal,
    updated_at: internal,
    updated_by: internal,
    updated_by_kind: internal,
  },
  // A role a funder changed or defined itself (migration 0199).
  'app.tenant_role': {
    tenant_id: internal,
    id: internal,
    key: internal,
    name: internal,
    description: internal,
    permissions: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'app.tenant_theme': {
    tenant_id: internal,
    id: internal,
    brand_colour: publicField,
    preset: publicField,
    logo: publicField,
    logo_type: publicField,
    tokens: publicField,
    updated_at: internal,
    updated_by: internal,
  },
  // A stylesheet is public once published. A draft is shown to whoever has its link.
  'app.portal_css': {
    tenant_id: internal,
    id: internal,
    css: publicField,
    published_at: internal,
    published_by: internal,
    draft: internal,
    draft_id: internal,
    drafted_at: internal,
    drafted_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  // A member's own calendar link (ADR 0093), its secret kept as a hash.
  'app.calendar_feed': {
    tenant_id: internal,
    id: internal,
    membership_id: internal,
    app: internal,
    token_hash: internal,
    created_at: internal,
    last_read_at: internal,
  },
  'app.list_download': {
    tenant_id: internal,
    id: internal,
    list: internal,
    row_count: internal,
    filters: internal,
    searched: internal,
    created_at: internal,
    created_by: internal,
  },
  'app.config_version': {
    tenant_id: internal,
    id: internal,
    entity_type: internal,
    entity_id: internal,
    version: internal,
    author_id: internal,
    author_kind: internal,
    diff: internal,
    created_at: internal,
  },
  'app.retention_policy': {
    tenant_id: internal,
    id: internal,
    policy: internal,
    days: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  // An uploaded file (ADR 0047). Its name often names a person. A linked
  // file follows its record's retention rule, as grants.application's, and
  // the file sweep removes it once released; a refused (infected or error)
  // row, linked to nothing, goes 12 months after its scan, the audit floor
  // (ADR 0030). A job's unlinked output goes when its request expires, 7 days
  // after it is made (ADR 0009, migration 0122). An erased row keeps no name,
  // hash or key.
  'app.file': {
    tenant_id: internal,
    id: internal,
    name: personal,
    content_type: internal,
    size_bytes: internal,
    sha256: internal,
    // The object this key names holds personal content, under the same rule.
    storage_key: internal,
    scan_state: internal,
    scanned_at: internal,
    scan_version: internal,
    linked_at: internal,
    released_at: internal,
    erased_at: internal,
    // Whether a worker job made the file (migration 0118) rather than a
    // person uploaded it.
    job_output: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  // A file on its way in parts (ADR 0065), beside its app.file row and gone
  // with it. The target names a record and a question by id.
  'app.file_upload': {
    tenant_id: internal,
    id: internal,
    created_by: internal,
    target: internal,
    storage_upload_id: internal,
    part_bytes: internal,
    parts: internal,
    finished_at: internal,
    refusal: internal,
    created_at: internal,
    updated_at: internal,
  },
  'app.file_upload_part': {
    tenant_id: internal,
    id: internal,
    file_id: internal,
    part: internal,
    etag: internal,
    created_at: internal,
    updated_at: internal,
  },
  // An invitation to the team (ADR 0010). The address names a person who may
  // never join, so every row goes 90 days after it expires, whatever its
  // status; a membership it made stays.
  'app.invitation': {
    tenant_id: invitation,
    id: invitation,
    email: { ...invitation, sensitivity: 'personal' },
    roles: invitation,
    token_hash: invitation,
    expires_at: invitation,
    status: invitation,
    accepted_membership_id: invitation,
    created_at: invitation,
    created_by: invitation,
    updated_at: invitation,
    updated_by: invitation,
  },
  // An idempotency key (ADR 0028): kept 2 days, its 24-hour expiry plus a
  // margin for the purge. The request hash digests values that may be
  // personal, so it is classified as they may be.
  'app.idempotency_key': {
    tenant_id: idempotencyKey,
    id: idempotencyKey,
    membership_id: idempotencyKey,
    client_id: idempotencyKey,
    route_id: idempotencyKey,
    key: idempotencyKey,
    request_hash: { ...idempotencyKey, sensitivity: 'personal' },
    state: idempotencyKey,
    status: idempotencyKey,
    created_id: idempotencyKey,
    created_at: idempotencyKey,
    expires_at: idempotencyKey,
  },
  // A rate-limit counter (ADR 0028), holding no tenant data: kept 1 day from
  // its window. Its key hash is a pseudonymous client identifier.
  'app.request_limit': {
    bucket: requestLimit,
    key_hash: { ...requestLimit, sensitivity: 'personal' },
    window_start: requestLimit,
    count: requestLimit,
    expires_at: requestLimit,
  },
  'app.audit_event': {
    tenant_id: audit,
    id: audit,
    occurred_at: audit,
    retain_until: audit,
    request_id: audit,
    actor_kind: audit,
    actor_id: audit,
    actor_member_kind: audit,
    action: audit,
    entity_type: audit,
    entity_id: audit,
    changes: audit,
    subject_party_id: audit,
    job_id: audit,
    origin_membership_id: audit,
    client_id: audit,
    connection_id: audit,
    reach_record_type: audit,
    reach_record_id: audit,
  },
  // What personal or free text said before a change (ADR 0141). It goes with
  // its event, with the record and with the person.
  'app.earlier_value': {
    tenant_id: audit,
    id: audit,
    audit_event_id: audit,
    entity_id: audit,
    subject_party_id: audit,
    field_id: audit,
    value: { ...audit, sensitivity: 'personal' },
  },
  // The queue register (ADR 0009): platform configuration.
  'app.job_queue': {
    name: internal,
    kind: internal,
    created_at: internal,
  },
  // Published events and each tenant's counter and consumer cursors (ADR
  // 0034). Events hold ids, codes and times only, and erasure changes none:
  // they expire on their 90-day rule. Counters and cursors are kept for the
  // life of the tenant.
  'app.event_outbox': {
    tenant_id: eventOutbox,
    id: eventOutbox,
    sequence: eventOutbox,
    type: eventOutbox,
    payload: eventOutbox,
    occurred_at: eventOutbox,
    request_id: eventOutbox,
    caused_by: eventOutbox,
    retain_until: eventOutbox,
  },
  'app.event_sequence': {
    tenant_id: internal,
    id: internal,
    last_sequence: internal,
  },
  'app.event_cursor': {
    tenant_id: internal,
    id: internal,
    consumer: internal,
    last_sequence: internal,
    updated_at: internal,
  },
  // A job acting for a member (ADR 0009): kept 7 days from completion, as
  // its output is. Its filters may name the party a subject access request
  // is about. Its audit event keeps the id, requester and permission.
  'app.job_request': {
    tenant_id: jobRequest,
    id: jobRequest,
    kind: jobRequest,
    requested_by: jobRequest,
    permission: jobRequest,
    filters: { ...jobRequest, sensitivity: 'personal' },
    field_ids: jobRequest,
    output_sensitivity: jobRequest,
    request_id: jobRequest,
    status: jobRequest,
    failure_code: jobRequest,
    output_file_id: jobRequest,
    requested_at: jobRequest,
    updated_at: jobRequest,
    completed_at: jobRequest,
    expires_at: jobRequest,
  },
  // A subject's data key for audit values (ADR 0027), wrapped by the
  // platform key: kept with its party, the key itself gone once destroyed.
  'app.subject_key': {
    tenant_id: internal,
    subject_party_id: internal,
    id: internal,
    wrapped_key: internal,
    kek_version: internal,
    created_at: internal,
    destroyed_at: internal,
  },
  // Who was erased, as ids and times, so a restore can erase them again
  // (ADR 0027). Plain ids: no foreign key, so no subject path.
  'app.erasure_ledger': {
    tenant_id: erasureLedger,
    id: erasureLedger,
    subject_party_id: erasureLedger,
    kind: erasureLedger,
    subject_key_id: erasureLedger,
    audit_event_id: erasureLedger,
    erased_at: erasureLedger,
    retain_until: erasureLedger,
  },
  // Whether this cell is being restored (ADR 0011): one row, no tenant's.
  'app.restore_mode': {
    id: internal,
    active: internal,
    request_id: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  // Notes and messages are personal in their bodies and internal in everything
  // else: their ids, sides, read times and the author, mention and creator
  // ids. They follow the application they are joined to, as
  // grants.application does: S11-102's retention functions enforce that, and
  // S11-106's erasure functions clear the bodies. A tag label is tenant
  // configuration, kept with the tenant; its check keeps it to a short word,
  // and a label must not name a person.
  // A task's title and detail are staff's account of work to do, written as configuration is.
  'app.task': {
    tenant_id: internal,
    id: internal,
    title: internal,
    detail: internal,
    status: internal,
    assignee_id: internal,
    due_on: internal,
    automatic: internal,
    done_at: internal,
    done_by: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'app.note': {
    tenant_id: internal,
    id: internal,
    body: personal,
    author_id: internal,
    created_at: internal,
  },
  'app.note_mention': {
    tenant_id: internal,
    id: internal,
    note_id: internal,
    membership_id: internal,
    created_at: internal,
  },
  'app.message_thread': {
    tenant_id: internal,
    id: internal,
    subject: personal,
    applicant_read_at: internal,
    staff_read_at: internal,
    created_at: internal,
  },
  'app.message': {
    tenant_id: internal,
    id: internal,
    thread_id: internal,
    side: internal,
    body: personal,
    author_membership_id: internal,
    author_person_id: internal,
    created_at: internal,
  },
  'app.tag': {
    tenant_id: internal,
    id: internal,
    label: internal,
    created_by: internal,
    created_at: internal,
  },
  // Embed settings (ADR 0035). The embed host reads the origins through
  // app.embed_origins() to build frame-ancestors; they are not shown on a page.
  'app.embed_origin': {
    tenant_id: internal,
    id: internal,
    origin: internal,
    created_by: internal,
    created_at: internal,
  },
  // Where a funder's imports come from and how their columns match (ADR 0067):
  // headings and a system's own words for a choice, never a row's value.
  'app.import_source': {
    tenant_id: internal,
    id: internal,
    name: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  'app.import_matching': {
    tenant_id: internal,
    id: internal,
    kind: internal,
    name: internal,
    source_id: internal,
    columns: internal,
    choices: internal,
    dates: internal,
    created_by: internal,
    created_at: internal,
    updated_by: internal,
    updated_at: internal,
  },
  'app.workflow_definition': {
    tenant_id: internal,
    id: internal,
    key: internal,
    created_at: internal,
    created_by: internal,
  },
  'app.workflow_definition_version': {
    tenant_id: internal,
    id: internal,
    definition_id: internal,
    version: internal,
    document: internal,
    created_at: internal,
    created_by: internal,
  },
  'app.approval_request': {
    tenant_id: audit,
    id: audit,
    definition_version_id: audit,
    definition_key: audit,
    step_id: audit,
    required_approvals: audit,
    status: audit,
    requested_by: audit,
    requested_at: audit,
    due_at: audit,
    closed_by: audit,
    close_reason: audit,
    closed_at: audit,
    updated_at: audit,
    retain_until: audit,
    authority: audit,
  },
  'app.approval_decision': {
    tenant_id: audit,
    id: audit,
    request_id: audit,
    decided_by: audit,
    outcome: audit,
    reason_code: audit,
    decided_at: audit,
    retain_until: audit,
  },
  // Teams and their members (ADR 0037): ids, a name that must not name a
  // person, and times, kept until the tenant leaves. A break-glass grant is
  // kept as long as the audit trail; its reason text is the member's own
  // words, sealed under their subject key, so erasure shreds it.
  // Questions a funder saves to reuse across forms (issue 196): wording and
  // how a question is answered, never an answer or a person.
  'app.question_bank': {
    tenant_id: internal,
    id: internal,
    question: internal,
    question_type: internal,
    label: internal,
    topic: internal,
    version: internal,
    retired_at: internal,
    retired_by: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  // Exchange rates a funder records (#144): a history of rates, about no one.
  'app.exchange_rate': {
    tenant_id: internal,
    id: internal,
    currency: internal,
    base_currency: internal,
    rate: internal,
    effective_on: internal,
    created_at: internal,
    created_by: internal,
  },
  // The warehouse's kept versions (#214): published values only, which are
  // public or internal, so a version holds nothing about a person.
  'app.warehouse_version': {
    tenant_id: internal,
    id: internal,
    sk: internal,
    change_seq: internal,
    table_name: internal,
    row_id: internal,
    row_hash: internal,
    row_values: internal,
    valid_from: internal,
    valid_to: internal,
  },
  // Warehouse feeds and their runs (#214): where the funder's warehouse is,
  // its sealed credential, and what each run sent. About no one.
  'app.warehouse_feed': {
    tenant_id: internal,
    id: internal,
    name: internal,
    kind: internal,
    target: internal,
    credential: internal,
    sealed_credential: internal,
    key_version: internal,
    schedule: internal,
    generation: internal,
    archived_at: internal,
    archived_by: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'app.warehouse_run': {
    tenant_id: internal,
    id: internal,
    feed_id: internal,
    reason: internal,
    requested_by: internal,
    requested_at: internal,
    status: internal,
    finished_at: internal,
    row_count: internal,
    whole: internal,
    sent_from: internal,
    sent_through: internal,
    generation: internal,
    model_version: internal,
    problem: internal,
    read_through: internal,
    read_all: internal,
    read_tools: internal,
    // A digest of every row sent at once, which gives nobody's details back.
    personal_digest: internal,
  },
  // Figures that come back from the funder's warehouse (ADR 0130): the table
  // each comes from, how each read went, and the figures themselves, which
  // are about organisations and what they applied for, never about a person.
  'app.warehouse_source': {
    tenant_id: internal,
    id: internal,
    feed_id: internal,
    name: internal,
    record: internal,
    table_name: internal,
    id_column: internal,
    date_column: internal,
    figures: internal,
    schedule: internal,
    archived_at: internal,
    archived_by: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'app.warehouse_read': {
    tenant_id: internal,
    id: internal,
    source_id: internal,
    reason: internal,
    requested_by: internal,
    requested_at: internal,
    status: internal,
    finished_at: internal,
    row_count: internal,
    record_count: internal,
    changed_count: internal,
    left_out: internal,
    problem: internal,
  },
  'app.warehouse_figure': {
    tenant_id: internal,
    id: internal,
    source_id: internal,
    organisation_id: internal,
    application_id: internal,
    figures: internal,
    as_of: internal,
    read_at: internal,
  },
  // Whether the funder sends personal data to its own warehouse, and who chose so (#368).
  'app.warehouse_personal_choice': {
    tenant_id: internal,
    id: internal,
    allowed: internal,
    chosen_by: internal,
    chosen_at: internal,
  },
  'app.team': {
    tenant_id: internal,
    id: internal,
    name: internal,
    archived_at: internal,
    archived_by: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'app.team_member': {
    tenant_id: internal,
    id: internal,
    team_id: internal,
    membership_id: internal,
    removed_at: internal,
    removed_by: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'app.break_glass': {
    tenant_id: audit,
    id: audit,
    membership_id: audit,
    record_type: audit,
    record_id: audit,
    reason_code: audit,
    reason_text_ciphertext: { ...audit, sensitivity: 'personal' },
    granted_at: audit,
    expires_at: audit,
    retain_until: audit,
  },
  'app.break_glass_review': {
    tenant_id: audit,
    id: audit,
    break_glass_id: audit,
    requester_membership_id: audit,
    reviewer_membership_id: audit,
    outcome: audit,
    reviewed_at: audit,
    retain_until: audit,
  },
  // Who was told that a restricted record was reached (ADR 0081).
  'app.access_alert': {
    tenant_id: internal,
    id: internal,
    kind: internal,
    break_glass_id: internal,
    record_type: internal,
    record_id: internal,
    recipient_membership_id: internal,
    status: internal,
    created_at: internal,
    updated_at: internal,
  },
  // Document template versions (ADR 0040) are configuration, kept for the
  // life of the tenant since documents pin them. A body holds the tenant's
  // own wording and merge field ids, never an answer's value.
  'app.document_template_version': {
    tenant_id: internal,
    id: internal,
    template_id: internal,
    version: internal,
    kind: internal,
    audience: internal,
    title: internal,
    merge_fields: internal,
    body: internal,
    created_by: internal,
    created_at: internal,
  },
  // A tenant's provider account (ADR 0040): its token is sealed, and the
  // callback reference is held only as its hash. Kept until it is closed.
  'app.signature_connection': {
    tenant_id: internal,
    id: internal,
    provider: internal,
    account_id: internal,
    api_token: internal,
    api_token_key_version: internal,
    callback_reference_hash: internal,
    callback_key_version: internal,
    status: internal,
    created_at: internal,
    updated_at: internal,
  },
  // Requests, signers and file links (ADR 0040) are kept as long as their
  // files: a signed request's under the rule of the record that asked for
  // it, any other 12 months after it closed (ADR 0047's audit floor), then
  // purged with them. The files sent and signed and the evidence are
  // personal through app.file, and are erased with the signer by
  // app.erase_subject_documents() (ADR 0027) until the statutory retention
  // ADR lets them outlive erasure. A provider reference is never exported.
  'app.signature_request': {
    tenant_id: internal,
    id: internal,
    connection_id: internal,
    status: internal,
    error_code: internal,
    provider_reference: internal,
    sent_sha256: internal,
    template_version_id: internal,
    expires_at: internal,
    created_by: internal,
    created_at: internal,
    updated_at: internal,
  },
  'app.signature_signer': {
    tenant_id: internal,
    id: internal,
    signature_request_id: internal,
    person_id: personal,
    signing_order: internal,
    status: internal,
    signed_at: internal,
    created_at: internal,
    updated_at: internal,
  },
  'app.signature_request_file': {
    tenant_id: internal,
    id: internal,
    signature_request_id: internal,
    role: internal,
    file_id: internal,
    created_at: internal,
  },
} satisfies ClassificationRegistry;

/**
 * Each table's path to the party its rows are about (ADR 0027). A file is
 * about the member who uploaded it, an invitation about the member it made,
 * if any, and a job request about the member who asked.
 */
export const appSubjects: SubjectPathRegistry = {
  'app.membership': { kind: 'account', column: 'user_id' },
  'app.file': { kind: 'join', column: 'created_by', table: 'app.membership' },
  'app.file_upload': { kind: 'join', column: 'created_by', table: 'app.membership' },
  'app.file_upload_part': { kind: 'join', column: 'file_id', table: 'app.file_upload' },
  'app.invitation': { kind: 'join', column: 'accepted_membership_id', table: 'app.membership' },
  'app.idempotency_key': {
    kind: 'unlinked',
    reason: 'A one-way digest of a request, which names no one and goes after 2 days.',
  },
  'app.request_limit': {
    kind: 'unlinked',
    reason: 'A hashed client key for rate limits, with no account or tenant.',
  },
  'app.audit_event': { kind: 'party', column: 'subject_party_id' },
  'app.earlier_value': { kind: 'party', column: 'subject_party_id' },
  'app.job_request': { kind: 'join', column: 'requested_by', table: 'app.membership' },
  'app.subject_key': { kind: 'party', column: 'subject_party_id' },
  // A note is about its author, as a file is about its uploader; the applicant
  // it concerns is reached through grants.application_note. An applicant's
  // message names them directly.
  'app.note': { kind: 'join', column: 'author_id', table: 'app.membership' },
  'app.message_thread': {
    kind: 'none',
    reason:
      'It names nobody. Its subject is reached through the application it is on, and given and erased there.',
  },
  'app.message': { kind: 'party', column: 'author_person_id' },
  // An approval is about the member who asked or decided; its subject is
  // reached through the module's link table.
  'app.approval_request': { kind: 'join', column: 'requested_by', table: 'app.membership' },
  'app.approval_decision': { kind: 'join', column: 'decided_by', table: 'app.membership' },
  'app.break_glass': { kind: 'join', column: 'membership_id', table: 'app.membership' },
  // A review is about the member whose emergency access it judges.
  'app.break_glass_review': {
    kind: 'join',
    column: 'requester_membership_id',
    table: 'app.membership',
  },
  'app.access_alert': {
    kind: 'join',
    column: 'recipient_membership_id',
    table: 'app.membership',
  },
  // A calendar link is about the member whose dates it gives.
  'app.calendar_feed': { kind: 'join', column: 'membership_id', table: 'app.membership' },
  // A list download is about the member who took it.
  'app.list_download': { kind: 'join', column: 'created_by', table: 'app.membership' },
  // A task is about the member who does it; the record it is for is reached
  // through the tool's own link table.
  'app.task': { kind: 'join', column: 'assignee_id', table: 'app.membership' },
  'app.signature_signer': { kind: 'party', column: 'person_id' },
};

const stored = ['hosting', 'backup'] as const;
const tenantPeople = ['applicant', 'applicant_contact', 'staff_member', 'reviewer'] as const;
const members = ['applicant', 'staff_member', 'reviewer'] as const;

/** A table of the tenant's own set-up, holding no person's data. */
const setUp: ProcessingEntry = {
  purpose: 'tenant_administration',
  legalBasis: 'contract',
  processors: stored,
  dataSubjects: [],
  dataCategories: [],
};
/** A figure about an organisation or its application, from the funder's own warehouse. */
const organisationFigure: ProcessingEntry = {
  purpose: 'party_records',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects: [],
  dataCategories: [],
};
/** A note, message or thread's working data, under the application it joins. */
const noteRecord: ProcessingEntry = {
  purpose: 'grant_applications',
  legalBasis: 'contract',
  processors: stored,
  dataSubjects: [],
  dataCategories: [],
};
/** A conversation's words, which its emails carry to the mail provider (ADR 0096). */
const emailedMessage: ProcessingEntry = {
  ...noteRecord,
  processors: [...stored, 'email'],
  dataSubjects: ['applicant', 'staff_member'],
  dataCategories: ['other'],
};
/** A job's platform record, holding no person's data. */
const jobRecord: ProcessingEntry = {
  purpose: 'background_jobs',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects: [],
  dataCategories: [],
};
/** A signature request's working data (ADR 0040); invitations go through the email outbox. */
const signatureRecord: ProcessingEntry = {
  purpose: 'decisions',
  legalBasis: 'contract',
  processors: [...stored, 'email'],
  dataSubjects: [],
  dataCategories: [],
};
const auditRow: ProcessingEntry = {
  purpose: 'audit',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects: tenantPeople,
  dataCategories: ['other'],
};

/** Who asked for or decided an approval, kept as evidence of separation of duties. */
const approval: ProcessingEntry = {
  purpose: 'audit',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects: ['staff_member'],
  dataCategories: ['identity'],
};

/** Who opened a restricted record in an emergency, and who checked (ADR 0037). */
const accessRecord: ProcessingEntry = {
  purpose: 'audit',
  legalBasis: 'legitimate_interests',
  processors: stored,
  dataSubjects: ['staff_member'],
  dataCategories: ['other'],
};

export const appProcessing: ProcessingRegistry<typeof app> = {
  'app.tenant': setUp,
  'app.membership': {
    purpose: 'tenant_administration',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: members,
    dataCategories: ['identity'],
  },
  'app.tenant_module': setUp,
  'app.tenant_role': setUp,
  'app.tenant_theme': setUp,
  'app.portal_css': setUp,
  'app.config_version': setUp,
  'app.retention_policy': setUp,
  'app.file': {
    purpose: 'file_storage',
    legalBasis: 'contract',
    processors: [...stored, 'malware_scanning'],
    dataSubjects: members,
    dataCategories: ['identity', 'other'],
  },
  'app.file_upload': {
    purpose: 'file_storage',
    legalBasis: 'contract',
    processors: stored,
    dataSubjects: members,
    dataCategories: ['other'],
  },
  'app.file_upload_part': {
    purpose: 'file_storage',
    legalBasis: 'contract',
    processors: stored,
    dataSubjects: members,
    dataCategories: ['other'],
  },
  'app.invitation': {
    purpose: 'tenant_administration',
    legalBasis: 'legitimate_interests',
    processors: [...stored, 'email'],
    dataSubjects: ['staff_member', 'reviewer'],
    dataCategories: ['contact'],
  },
  'app.idempotency_key': {
    purpose: 'service_reliability',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: members,
    dataCategories: ['other'],
  },
  'app.request_limit': {
    purpose: 'service_reliability',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: ['visitor'],
    dataCategories: ['online_identifiers'],
  },
  // A calendar link gives its owner's own dates to the calendar they chose.
  'app.calendar_feed': {
    purpose: 'tenant_administration',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: members,
    dataCategories: ['other'],
  },
  'app.audit_event': auditRow,
  'app.earlier_value': { ...auditRow, dataSubjects: tenantPeople, dataCategories: ['other'] },
  // Who downloaded which list, kept as evidence beside the audit event.
  'app.list_download': auditRow,
  'app.task': {
    purpose: 'tenant_administration',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: ['staff_member'],
    dataCategories: ['other'],
  },
  'app.job_queue': jobRecord,
  // Ids and codes only, with no subject path: they state none.
  'app.event_outbox': jobRecord,
  'app.event_sequence': jobRecord,
  'app.event_cursor': jobRecord,
  'app.job_request': {
    purpose: 'background_jobs',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: tenantPeople,
    dataCategories: ['identity'],
  },
  'app.subject_key': auditRow,
  // Its party ids have no foreign key, so no subject path: it states none.
  'app.erasure_ledger': { ...auditRow, dataSubjects: [], dataCategories: [] },
  'app.restore_mode': {
    purpose: 'service_reliability',
    legalBasis: 'legitimate_interests',
    processors: stored,
    dataSubjects: [],
    dataCategories: [],
  },
  'app.note': {
    ...noteRecord,
    dataSubjects: ['applicant', 'staff_member'],
    dataCategories: ['other'],
  },
  'app.note_mention': noteRecord,
  'app.message_thread': emailedMessage,
  'app.message': emailedMessage,
  'app.tag': setUp,
  'app.embed_origin': setUp,
  'app.import_source': setUp,
  'app.import_matching': setUp,
  'app.workflow_definition': setUp,
  'app.workflow_definition_version': setUp,
  'app.approval_request': approval,
  'app.approval_decision': approval,
  'app.question_bank': setUp,
  'app.exchange_rate': setUp,
  'app.warehouse_version': setUp,
  'app.warehouse_feed': setUp,
  'app.warehouse_run': setUp,
  'app.warehouse_personal_choice': setUp,
  'app.warehouse_source': setUp,
  'app.warehouse_read': setUp,
  'app.warehouse_figure': organisationFigure,
  'app.team': setUp,
  'app.team_member': setUp,
  'app.break_glass': accessRecord,
  'app.break_glass_review': accessRecord,
  'app.access_alert': accessRecord,
  'app.document_template_version': setUp,
  'app.signature_connection': setUp,
  'app.signature_request': signatureRecord,
  'app.signature_signer': {
    ...signatureRecord,
    dataSubjects: ['applicant', 'applicant_contact'],
    dataCategories: ['identity'],
  },
  'app.signature_request_file': signatureRecord,
};
