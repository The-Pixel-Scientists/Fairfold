// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the fundraising schema (migration 0446, ADR
// 0016, ADR 0075): what supporters give, promise and are asked for, and the
// Gift Aid claimed on it. Every record about a supporter names a party of
// the shared record, and subject access includes it.
//
// What is written about a supporter in a note or a letter is personal, and
// an erasure empties it. What they gave stays as the record of the
// charity's income, and with the party erased it names nobody.
//
// The name and home address on a Gift Aid declaration, and on the lines of
// a claim, are kept for as long as HMRC asks: six years after the end of
// the financial year of the last gift claimed on. The nightly sweep then
// empties them (migration 0447). A declaration nothing was claimed on has
// no such day, and an erasure empties it at once.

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
const personal: FieldClassification = { ...internal, sensitivity: 'personal' };
/** A donor's name and home address, as HMRC has them. */
const claimed: FieldClassification = {
  sensitivity: 'personal',
  retention: { kind: 'fixed', days: 1, from: 'keep_until', policy: 'gift_aid_records' },
};

const key = { tenant_id: internal, id: internal } as const;
const made = { created_at: internal, created_by: internal } as const;
const changed = { ...made, updated_at: internal, updated_by: internal } as const;

export const fundraising = {
  'fundraising.settings': {
    ...key,
    contact_purposes: internal,
    gift_aid: internal,
    lapse_months: internal,
    late_days: internal,
    letters: internal,
    thank_days: internal,
    updated_at: internal,
    updated_by: internal,
    warn_days: internal,
    words: internal,
  },
  'fundraising.campaign': {
    ...key,
    close_note: internal,
    closed_at: internal,
    closed_by: internal,
    currency: internal,
    ends_on: internal,
    fund_id: internal,
    kind_key: internal,
    lead_id: internal,
    name: internal,
    parent_id: internal,
    starts_on: internal,
    summary: internal,
    target_minor: internal,
    ...changed,
  },
  'fundraising.ask': {
    ...key,
    amount_minor: internal,
    campaign_id: internal,
    closed_on: internal,
    currency: internal,
    decision_on: internal,
    fund_id: internal,
    kind_key: internal,
    likelihood: internal,
    name: personal,
    next_on: internal,
    next_step: personal,
    note: personal,
    owner_id: internal,
    party_id: internal,
    stage_key: internal,
    stage_since: internal,
    ...changed,
  },
  'fundraising.promise': {
    ...key,
    amount_minor: internal,
    ask_id: internal,
    campaign_id: internal,
    currency: internal,
    donor_party_id: internal,
    ends_on: internal,
    frequency: internal,
    fund_id: internal,
    kind: internal,
    method_key: internal,
    note: personal,
    starts_on: internal,
    stop_reason: personal,
    stopped_on: internal,
    waived_minor: internal,
    ...changed,
  },
  'fundraising.promise_date': {
    ...key,
    amount_minor: internal,
    due_on: internal,
    promise_id: internal,
    ...made,
  },
  'fundraising.legacy': {
    ...key,
    campaign_id: internal,
    closed_on: internal,
    contact_party_id: internal,
    currency: internal,
    donor_party_id: internal,
    estate_name: personal,
    estimate_minor: internal,
    expected_on: internal,
    fund_id: internal,
    note: personal,
    share: internal,
    stage_key: internal,
    told_on: internal,
    ...changed,
  },
  'fundraising.gift_import': {
    ...key,
    file_name: internal,
    gifts: internal,
    ...made,
  },
  'fundraising.gift': {
    ...key,
    amount_minor: internal,
    ask_id: internal,
    benefit_minor: internal,
    campaign_id: internal,
    currency: internal,
    donor_party_id: internal,
    fund_id: internal,
    gift_aid_bar: internal,
    import_id: internal,
    legacy_id: internal,
    method_key: internal,
    note: personal,
    promise_id: internal,
    received_on: internal,
    reference: personal,
    restriction: personal,
    status: internal,
    thanks_wanted: internal,
    void_reason: internal,
    voided_at: internal,
    voided_by: internal,
    ...changed,
  },
  'fundraising.declaration': {
    ...key,
    address: claimed,
    confirmed_on: internal,
    donor_party_id: internal,
    emptied_at: internal,
    ended_on: internal,
    first_name: claimed,
    from_on: internal,
    gift_id: internal,
    given_on: internal,
    house: claimed,
    keep_until: internal,
    last_name: claimed,
    overseas: internal,
    postcode: claimed,
    title: claimed,
    way: internal,
    wording: internal,
    ...changed,
  },
  'fundraising.claim': {
    ...key,
    hmrc_reference: internal,
    note: internal,
    number: internal,
    rate_percent: internal,
    received_minor: internal,
    sent_on: internal,
    settled_on: internal,
    status: internal,
    to_on: internal,
    ...changed,
  },
  'fundraising.claim_line': {
    ...key,
    claim_id: internal,
    declaration_id: internal,
    donation_minor: internal,
    donor_party_id: internal,
    emptied_at: internal,
    first_name: claimed,
    gift_id: internal,
    given_on: internal,
    house: claimed,
    keep_until: internal,
    kind: internal,
    last_name: claimed,
    overseas: internal,
    postcode: claimed,
    title: claimed,
    ...made,
  },
  'fundraising.letter': {
    ...key,
    body: personal,
    donor_party_id: internal,
    outcome_code: internal,
    person_id: internal,
    sent_on: internal,
    status: internal,
    subject: personal,
    template_key: internal,
    way: internal,
    ...made,
  },
  'fundraising.letter_gift': {
    ...key,
    gift_id: internal,
    letter_id: internal,
  },
  'fundraising.ask_task': {
    ...key,
    ask_id: internal,
    task_id: internal,
  },
} as const satisfies ClassificationRegistry;

const none = (reason: string) => ({ kind: 'none', reason }) as const;
const donor = { kind: 'party', column: 'donor_party_id' } as const;

export const fundraisingSubjects: SubjectPathRegistry = {
  'fundraising.settings': none("The organisation's own words, letters and reminders."),
  'fundraising.campaign': none("The organisation's own campaigns, which name no party."),
  'fundraising.ask': { kind: 'party', column: 'party_id' },
  'fundraising.promise': donor,
  'fundraising.promise_date': { kind: 'join', column: 'promise_id', table: 'fundraising.promise' },
  'fundraising.legacy': { kind: 'parties', columns: ['donor_party_id', 'contact_party_id'] },
  'fundraising.gift_import': none('That a file of gifts was taken in, and by whom.'),
  'fundraising.gift': donor,
  'fundraising.declaration': donor,
  'fundraising.claim': none('A claim for many gifts at once; each line names its donor.'),
  'fundraising.claim_line': donor,
  'fundraising.letter': { kind: 'parties', columns: ['donor_party_id', 'person_id'] },
  'fundraising.letter_gift': { kind: 'join', column: 'letter_id', table: 'fundraising.letter' },
  'fundraising.ask_task': none('Which ask a task is about, by its id.'),
};

/** Raising money and thanking those who give. Each basis is a proposal for the solicitor. */
const record = (
  dataSubjects: ProcessingEntry['dataSubjects'] = [],
  dataCategories: ProcessingEntry['dataCategories'] = [],
  change: Partial<ProcessingEntry> = {},
): ProcessingEntry => ({
  purpose: 'fundraising',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects,
  dataCategories,
  ...change,
});

/** What HMRC requires a charity that claims Gift Aid to hold. */
const legal = { legalBasis: 'legal_obligation' } as const;

export const fundraisingProcessing: ProcessingRegistry<typeof fundraising> = {
  'fundraising.settings': record(),
  'fundraising.campaign': record(),
  'fundraising.ask': record(['donor'], ['financial', 'other']),
  'fundraising.promise': record(['donor'], ['financial', 'other']),
  'fundraising.promise_date': record(['donor'], ['financial']),
  'fundraising.legacy': record(['donor'], ['identity', 'financial', 'other']),
  'fundraising.gift_import': record(),
  'fundraising.gift': record(['donor'], ['financial', 'other']),
  'fundraising.declaration': record(['donor'], ['identity', 'contact'], legal),
  'fundraising.claim': record([], [], legal),
  'fundraising.claim_line': record(['donor'], ['identity', 'contact', 'financial'], legal),
  'fundraising.letter': record(['donor'], ['identity', 'other'], {
    processors: ['hosting', 'backup', 'email'],
  }),
  'fundraising.letter_gift': record(['donor'], ['other']),
  'fundraising.ask_task': record(),
};
