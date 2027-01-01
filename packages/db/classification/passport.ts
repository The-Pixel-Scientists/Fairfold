// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the passport schema (migrations 0420 and 0421,
// ADR 0016, ADR 0084). A profile describes an organisation, so its name, numbers,
// words about its work, figures and dates are internal, as an organisation's
// are in the shared record. How to reach it is personal: for a small group
// the address, the email and the phone are often somebody's own, and so is
// the name on a bank account. The answers to an organisation's own questions
// and the notes on a document can say anything, so they are personal too.
//
// A person in a profile is named by person_id, and their name stays in the
// shared record. The files behind documents are app.file's to classify.
//
// Every row is kept for the tenant's lifetime: a version of a policy is the
// record of what was in force, and of what a funder was given.
//
// What crosses in a share is personal on both sides, since it holds the
// words and contact details above. A name in one goes when that person is
// erased; the rest is the record of what an organisation approved and of
// what a funder decided on.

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

const key = { tenant_id: internal, id: internal } as const;
const changed = {
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const passport = {
  'passport.document_kind': {
    ...key,
    code: internal,
    name: internal,
    guidance: internal,
    needed: internal,
    lasts_months: internal,
    remind_days: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'passport.profile': {
    ...key,
    name: internal,
    other_name: internal,
    legal_form: internal,
    charity_number: internal,
    company_number: internal,
    founded_on: internal,
    purpose: internal,
    activities: internal,
    beneficiaries: internal,
    works_in: internal,
    email: personal,
    phone: personal,
    website: internal,
    address_line1: personal,
    address_line2: personal,
    address_town: personal,
    address_postcode: personal,
    address_country_code: internal,
    confirmed_at: internal,
    confirmed_by: internal,
    ...changed,
  },
  'passport.extra_detail': {
    ...key,
    label: internal,
    answer: personal,
    position: internal,
    ...changed,
  },
  'passport.profile_person': {
    ...key,
    person_id: internal,
    role: internal,
    is_trustee: internal,
    is_main_contact: internal,
    is_signatory: internal,
    started_on: internal,
    ended_on: internal,
    ...changed,
  },
  'passport.document': {
    ...key,
    kind_id: internal,
    title: internal,
    archived_at: internal,
    ...changed,
  },
  'passport.document_version': {
    ...key,
    document_id: internal,
    number: internal,
    file_id: internal,
    approved_on: internal,
    expires_on: internal,
    note: personal,
    ...changed,
  },
  'passport.profile_year': {
    ...key,
    ended_on: internal,
    currency: internal,
    income_minor: internal,
    spending_minor: internal,
    reserves_minor: internal,
    employees: internal,
    volunteers: internal,
    accounts_checked: internal,
    document_id: internal,
    ...changed,
  },
  'passport.bank_evidence': {
    ...key,
    account_name: personal,
    bank_name: internal,
    last_four: personal,
    document_id: internal,
    closed_on: internal,
    ...changed,
  },
  'passport.document_reminder': {
    ...key,
    version_id: internal,
    kind: internal,
    expires_on: internal,
    recipient_membership_id: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
  'passport.request_template': {
    ...key,
    name: internal,
    sections: internal,
    documents: internal,
    for_applicants: internal,
    ...changed,
  },
  'passport.profile_request': {
    ...key,
    organisation_id: internal,
    application_id: internal,
    purpose: internal,
    sections: internal,
    documents: internal,
    closes_on: internal,
    token_hash: internal,
    token_expires_at: internal,
    asked_from: internal,
    status: internal,
    opened_at: internal,
    answered_at: internal,
    ...changed,
  },
  'passport.received_profile': {
    ...key,
    request_id: internal,
    source_tenant_id: internal,
    sections: internal,
    shared_content: personal,
    received_at: internal,
  },
  'passport.received_person': {
    ...key,
    received_id: internal,
    position: internal,
    name: personal,
    role: internal,
    is_trustee: internal,
    is_main_contact: internal,
    is_signatory: internal,
    started_on: internal,
    person_id: internal,
    matched_by: internal,
    updated_at: internal,
  },
  'passport.received_document': {
    ...key,
    received_id: internal,
    position: internal,
    title: internal,
    approved_on: internal,
    expires_on: internal,
    not_held: internal,
    source_document_id: internal,
    file_id: internal,
  },
  'passport.funder_connection': {
    ...key,
    funder_tenant_id: internal,
    funder_name: internal,
    stopped_at: internal,
    stopped_by: internal,
    ...changed,
  },
  'passport.share': {
    ...key,
    connection_id: internal,
    request_id: internal,
    purpose: internal,
    asked_sections: internal,
    asked_documents: internal,
    closes_on: internal,
    sections: internal,
    status: internal,
    shared_content: personal,
    // Staff's account of a decision about their own organisation, as a variation's reason is.
    reason: internal,
    opened_at: internal,
    opened_by: internal,
    decided_at: internal,
    decided_by: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'passport.share_person': {
    ...key,
    share_id: internal,
    position: internal,
    person_id: internal,
    name: personal,
    role: internal,
    is_trustee: internal,
    is_main_contact: internal,
    is_signatory: internal,
    started_on: internal,
  },
  'passport.share_document': {
    ...key,
    share_id: internal,
    position: internal,
    document_id: internal,
    version_id: internal,
    title: internal,
    expires_on: internal,
    not_held: internal,
    delivered_at: internal,
  },
} satisfies ClassificationRegistry;

const organisation = {
  kind: 'none',
  reason:
    "It describes the workspace's own organisation, not a person, and links to no party, though its words and contact details may be somebody's.",
} as const;

export const passportSubjects: SubjectPathRegistry = {
  'passport.profile': organisation,
  'passport.extra_detail': organisation,
  'passport.document_version': organisation,
  'passport.bank_evidence': organisation,
  'passport.profile_person': { kind: 'party', column: 'person_id' },
  'passport.profile_request': { kind: 'party', column: 'organisation_id' },
  'passport.received_profile': {
    kind: 'join',
    column: 'request_id',
    table: 'passport.profile_request',
  },
  'passport.received_person': { kind: 'party', column: 'person_id' },
  'passport.share': organisation,
  'passport.share_person': { kind: 'party', column: 'person_id' },
};

/** `staff_member` stands for the organisation's own people, trustees included. */
const record = (named: boolean): ProcessingEntry => ({
  purpose: 'tenant_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: named ? ['staff_member'] : [],
  dataCategories: named ? ['identity', 'contact', 'other'] : [],
});

/** A funder's copy of another organisation's profile, kept for its grant decisions. */
const given: ProcessingEntry = {
  purpose: 'grant_applications',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: ['applicant_contact'],
  dataCategories: ['identity', 'contact', 'other'],
};

export const passportProcessing: ProcessingRegistry<typeof passport> = {
  'passport.document_kind': record(false),
  'passport.profile': record(true),
  'passport.extra_detail': record(true),
  'passport.profile_person': record(true),
  'passport.document': record(false),
  'passport.document_version': record(true),
  'passport.profile_year': record(false),
  'passport.bank_evidence': record(true),
  'passport.document_reminder': record(false),
  'passport.request_template': record(false),
  'passport.profile_request': record(false),
  'passport.received_profile': given,
  'passport.received_person': given,
  'passport.received_document': { ...given, dataSubjects: [], dataCategories: [] },
  'passport.funder_connection': record(false),
  'passport.share': record(true),
  'passport.share_person': record(true),
  'passport.share_document': record(false),
};
