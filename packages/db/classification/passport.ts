// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the passport schema (migration 0553, ADR 0016,
// ADR 0084). A profile describes an organisation, so its name, numbers,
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
};

/** `staff_member` stands for the organisation's own people, trustees included. */
const record = (named: boolean): ProcessingEntry => ({
  purpose: 'tenant_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: named ? ['staff_member'] : [],
  dataCategories: named ? ['identity', 'contact', 'other'] : [],
});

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
};
