// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the membership schema (migrations 0448 to 0451
// and 0466, ADR 0016, ADR 0078). How an organisation runs its membership, its grades,
// its events and the checks it makes are its own words and must not name a
// person; the screens say so beside the box. membership.member names one
// person or organisation in the shared record, and nearly every other row
// about them names their member row, so one path reaches them all. Someone
// who looks after an organisation's membership, books a place or is written
// to is named on that row.
//
// Free text about a member is personal: staff's note, what they sent, what
// they were told, what a payment was marked with, and everything in their
// development record and directory entry. It is cleared or deleted when they
// are erased. What stays is ids, days, codes and amounts, the organisation's
// record of who was a member, in which grade and what was paid.
//
// The register is kept for the tenant's lifetime: a professional body answers
// for who was a member, and in good standing, many years later. How long what
// a former member wrote is kept beside it is the organisation's to say
// (membership.setting.keep_years). Then the words, evidence, directory entry
// and contacts go. What a charge and a payment were marked with stays with
// the amounts, as part of the accounts.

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

const untilCleared = {
  kind: 'tool_setting',
  policy: 'member_writing',
  setting: 'membership.setting.keep_years',
} as const;
/** What goes once a former member's time is up. */
const cleared: FieldClassification = { sensitivity: 'internal', retention: untilCleared };
const clearedWords: FieldClassification = { sensitivity: 'personal', retention: untilCleared };

const key = { tenant_id: internal, id: internal } as const;
const changed = {
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const membership = {
  'membership.setting': {
    ...key,
    currency: internal,
    intro: internal,
    pay_words: internal,
    year_kind: internal,
    year_month: internal,
    part_year: internal,
    starts_when_paid: internal,
    pay_days: internal,
    renew_days: internal,
    remind_before: internal,
    remind_after: internal,
    grace_days: internal,
    needs_approval: internal,
    number_prefix: internal,
    next_number: internal,
    emails_members: internal,
    directory: internal,
    development: internal,
    development_unit: internal,
    development_month: internal,
    keep_years: internal,
    certificates: internal,
    certificate_words: internal,
    certificate_signer: internal,
    ...changed,
  },
  'membership.grade': {
    ...key,
    name: internal,
    who: internal,
    summary: internal,
    criteria: internal,
    post_nominals: internal,
    price_minor: internal,
    joining_minor: internal,
    months: internal,
    open: internal,
    form_id: internal,
    development_target: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'membership.list_item': {
    ...key,
    list: internal,
    name: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'membership.member': {
    ...key,
    person_id: internal,
    organisation_id: internal,
    number: internal,
    status: internal,
    grade_id: internal,
    joined_on: internal,
    returned_on: internal,
    ended_on: internal,
    leaving_reason_id: internal,
    note: clearedWords,
    cleared_at: internal,
    ...changed,
  },
  'membership.contact': {
    tenant_id: cleared,
    id: cleared,
    member_id: cleared,
    person_id: cleared,
    created_at: cleared,
    created_by: cleared,
  },
  'membership.application': {
    ...key,
    member_id: internal,
    kind: internal,
    grade_id: internal,
    from_grade_id: internal,
    source: internal,
    message: clearedWords,
    response_id: cleared,
    status: internal,
    decision_words: clearedWords,
    decided_at: internal,
    decided_by: internal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    ...changed,
  },
  'membership.term': {
    ...key,
    member_id: internal,
    grade_id: internal,
    starts_on: internal,
    ends_on: internal,
    ...changed,
  },
  'membership.charge': {
    ...key,
    member_id: internal,
    kind: internal,
    words: personal,
    amount_minor: internal,
    currency: internal,
    due_on: internal,
    status: internal,
    settled_on: internal,
    write_off_reason_id: internal,
    grade_id: internal,
    covers_from: internal,
    covers_to: internal,
    term_id: internal,
    ...changed,
  },
  'membership.payment': {
    ...key,
    charge_id: internal,
    amount_minor: internal,
    kind: internal,
    paid_on: internal,
    method_id: internal,
    reference: personal,
    corrects_id: internal,
    created_at: internal,
    created_by: internal,
    updated_at: internal,
  },
  'membership.notice': {
    ...key,
    member_id: internal,
    person_id: internal,
    kind: internal,
    term_id: internal,
    step: internal,
    moved_from: internal,
    moved_to: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
  'membership.event': {
    ...key,
    event_id: internal,
    starts_time: internal,
    ends_time: internal,
    open: internal,
    closes_on: internal,
    price_minor: internal,
    joining_words: internal,
    ...changed,
  },
  'membership.event_price': {
    ...key,
    event_id: internal,
    grade_id: internal,
    price_minor: internal,
    created_at: internal,
    created_by: internal,
  },
  'membership.booking': {
    ...key,
    event_id: internal,
    member_id: internal,
    person_id: internal,
    attendee_id: internal,
    status: internal,
    source: internal,
    charge_id: internal,
    ...changed,
  },
  'membership.plan': {
    ...key,
    member_id: internal,
    starts_on: internal,
    ends_on: internal,
    aims: clearedWords,
    looking_back: clearedWords,
    ...changed,
  },
  'membership.goal': {
    ...key,
    member_id: internal,
    plan_id: internal,
    words: clearedWords,
    how: clearedWords,
    due_on: internal,
    done_on: internal,
    // Not `outcome`: a personal column's name is hidden wherever a log line uses it.
    came_of_it: clearedWords,
    ...changed,
  },
  'membership.activity': {
    ...key,
    member_id: internal,
    done_on: internal,
    kind_id: internal,
    title: clearedWords,
    amount: internal,
    learned: clearedWords,
    goal_id: internal,
    booking_id: internal,
    ...changed,
  },
  'membership.evidence': {
    tenant_id: cleared,
    id: cleared,
    member_id: cleared,
    activity_id: cleared,
    file_id: cleared,
    created_at: cleared,
    created_by: cleared,
  },
  'membership.review': {
    ...key,
    title: internal,
    starts_on: internal,
    ends_on: internal,
    grade_ids: internal,
    skip_years: internal,
    method: internal,
    seed: internal,
    requested: internal,
    population: internal,
    words: internal,
    reply_by: internal,
    closed_at: internal,
    ...changed,
  },
  'membership.review_member': {
    ...key,
    review_id: internal,
    member_id: internal,
    rank: internal,
    status: internal,
    sent_at: internal,
    answer: clearedWords,
    note: clearedWords,
    decided_at: internal,
    decided_by: internal,
    ...changed,
  },
  'membership.directory_entry': {
    tenant_id: cleared,
    id: cleared,
    member_id: cleared,
    shown: cleared,
    for_anyone: cleared,
    about: clearedWords,
    place: clearedWords,
    link: clearedWords,
    show_email: cleared,
    interest_ids: cleared,
    created_at: cleared,
    created_by: cleared,
    updated_at: cleared,
    updated_by: cleared,
  },
} satisfies ClassificationRegistry;

const viaMember = {
  kind: 'join',
  column: 'member_id',
  table: 'membership.member',
} as const;

export const membershipSubjects: SubjectPathRegistry = {
  'membership.member': { kind: 'parties', columns: ['person_id', 'organisation_id'] },
  'membership.contact': { kind: 'party', column: 'person_id' },
  'membership.booking': { kind: 'party', column: 'person_id' },
  'membership.notice': { kind: 'party', column: 'person_id' },
  'membership.application': viaMember,
  'membership.term': viaMember,
  'membership.charge': viaMember,
  'membership.plan': viaMember,
  'membership.goal': viaMember,
  'membership.activity': viaMember,
  'membership.evidence': viaMember,
  'membership.review_member': viaMember,
  'membership.directory_entry': viaMember,
  'membership.payment': { kind: 'join', column: 'charge_id', table: 'membership.charge' },
};

const setUp: ProcessingEntry = {
  purpose: 'membership',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};
// Members join under a contract: what they get, what it costs and when it ends.
const about = (
  ...dataCategories: ProcessingEntry['dataCategories'][number][]
): ProcessingEntry => ({
  ...setUp,
  legalBasis: 'contract',
  dataSubjects: ['member'],
  dataCategories,
});

export const membershipProcessing: ProcessingRegistry<typeof membership> = {
  'membership.setting': setUp,
  'membership.grade': setUp,
  'membership.list_item': setUp,
  'membership.member': about('identity', 'other'),
  'membership.contact': about('identity'),
  'membership.application': about('other'),
  'membership.term': about('other'),
  'membership.charge': about('financial'),
  'membership.payment': about('financial'),
  'membership.notice': { ...about('other'), processors: ['hosting', 'backup', 'email'] },
  'membership.event': setUp,
  'membership.event_price': setUp,
  'membership.booking': about('other'),
  'membership.plan': about('other'),
  'membership.goal': about('other'),
  'membership.activity': about('other'),
  'membership.evidence': {
    ...about('other'),
    processors: ['hosting', 'backup', 'malware_scanning'],
  },
  'membership.review': setUp,
  'membership.review_member': about('other'),
  'membership.directory_entry': about('identity', 'contact', 'other'),
};
