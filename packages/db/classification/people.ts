// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the people schema, Recruitment's own (migrations
// 0425 and 0426, ADR 0016, ADR 0077). How an organisation recruits, its
// vacancies, what it scores and what it asks are its own words and must not
// name a person; the screens say so beside the box. people.candidate names
// one person in the shared record, and every other row about someone names
// their candidate row, so one path reaches them all.
//
// Free text about a candidate is personal: what they sent, staff's note, a
// scorer's comments, why they were moved on, what an offer says. What an
// organisation checks before someone starts is recorded as seen, with its
// level and day: what it says is never asked for or stored (ADR 0041).
//
// The tenant's own setting decides how long a candidate's record is kept
// once their application ends. people.clear_candidate() then removes every
// personal and special category value, the files, the link to the person and
// their own account from what they did (migration 0472), and the ids, dates
// and scores that stay are kept for the tenant's lifetime, for its figures.
// The daily job calls it, and so does erasure.
//
// A referee is not in the shared record. Their name, address and words belong
// to the candidate they are about, and are deleted with them (ADR 0095).
//
// Equality answers are special category data given under their own consent
// (ADR 0032). That someone gave them, when, and against which notice is
// classified with them.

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
const special: FieldClassification = {
  sensitivity: 'special_category',
  retention: { kind: 'tenant_lifetime' },
};

const key = { tenant_id: internal, id: internal } as const;
const changed = {
  created_at: internal,
  created_by: internal,
  updated_at: internal,
  updated_by: internal,
} as const;

export const people = {
  'people.setting': {
    ...key,
    intro: internal,
    needs_approval: internal,
    blind: internal,
    scorers_needed: internal,
    score_words: internal,
    keep_months: internal,
    keep_hired_months: internal,
    emails_candidates: internal,
    monitoring_questions: internal,
    ...changed,
  },
  'people.stage': {
    ...key,
    name: internal,
    kind: internal,
    position: internal,
    portal_words: internal,
    archived_at: internal,
    ...changed,
  },
  'people.list_item': {
    ...key,
    list: internal,
    name: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'people.vacancy': {
    ...key,
    title: internal,
    reference: internal,
    summary: internal,
    description: internal,
    place: internal,
    hours: internal,
    contract_id: internal,
    salary_from_minor: internal,
    salary_to_minor: internal,
    currency: internal,
    salary_per: internal,
    salary_note: internal,
    posts: internal,
    business_case: internal,
    closes_at: internal,
    form_id: internal,
    hidden_fields: internal,
    blind: internal,
    scorers_needed: internal,
    referees_wanted: internal,
    score_words: internal,
    lead_membership_id: internal,
    status: internal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    opened_at: internal,
    closed_at: internal,
    sift_finished_at: internal,
    ...changed,
  },
  'people.panel_member': {
    ...key,
    vacancy_id: internal,
    membership_id: internal,
    sifts: internal,
    interviews: internal,
    ...changed,
  },
  'people.criterion': {
    ...key,
    vacancy_id: internal,
    name: internal,
    guidance: internal,
    essential: internal,
    at_sift: internal,
    at_interview: internal,
    weight: internal,
    position: internal,
    ...changed,
  },
  'people.wanted_document': {
    ...key,
    vacancy_id: internal,
    item_id: internal,
    required: internal,
    created_at: internal,
    created_by: internal,
  },
  'people.question': {
    ...key,
    vacancy_id: internal,
    criterion_id: internal,
    words: internal,
    listen_for: internal,
    position: internal,
    ...changed,
  },
  'people.candidate': {
    ...key,
    vacancy_id: internal,
    number: internal,
    person_id: internal,
    source: internal,
    heard_id: internal,
    response_id: internal,
    message: personal,
    note: personal,
    stage_id: internal,
    applied_at: internal,
    ended_at: internal,
    cleared_at: internal,
    ...changed,
  },
  'people.stage_move': {
    ...key,
    candidate_id: internal,
    from_stage_id: internal,
    to_stage_id: internal,
    reason_id: internal,
    note: personal,
    created_at: internal,
    created_by: internal,
  },
  'people.sheet': {
    ...key,
    candidate_id: internal,
    panel_member_id: internal,
    step: internal,
    comment: personal,
    submitted_at: internal,
    ...changed,
  },
  'people.score': {
    ...key,
    sheet_id: internal,
    criterion_id: internal,
    score: internal,
    note: personal,
    created_at: internal,
    updated_at: internal,
  },
  'people.slot': {
    ...key,
    vacancy_id: internal,
    stage_id: internal,
    starts_at: internal,
    ends_at: internal,
    place: internal,
    candidate_id: internal,
    booked_at: internal,
    outcome: internal,
    ...changed,
  },
  'people.offer': {
    ...key,
    candidate_id: internal,
    status: internal,
    salary_minor: internal,
    currency: internal,
    salary_per: internal,
    starts_on: internal,
    reply_by: internal,
    terms: personal,
    answered_at: internal,
    answer_note: personal,
    ...changed,
  },
  'people.offer_check': {
    ...key,
    candidate_id: internal,
    item_id: internal,
    level: internal,
    seen_on: internal,
    seen_by: internal,
    ...changed,
  },
  'people.document': {
    ...key,
    candidate_id: internal,
    item_id: internal,
    file_id: internal,
    created_at: internal,
    created_by: internal,
  },
  'people.monitoring_response': {
    ...key,
    vacancy_id: internal,
    candidate_id: internal,
    questions: internal,
    answers: special,
    privacy_notice_version: special,
    consent_given_at: special,
  },
  'people.notice': {
    ...key,
    candidate_id: internal,
    kind: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
  'people.named_referee': {
    ...key,
    candidate_id: internal,
    name: personal,
    email: personal,
    capacity: personal,
    ask_first: internal,
    created_at: internal,
    created_by: internal,
  },
  'people.reference': {
    ...key,
    candidate_id: internal,
    name: personal,
    email: personal,
    capacity: personal,
    status: internal,
    token_hash: internal,
    asked_at: internal,
    asks: internal,
    expires_at: internal,
    answered_at: internal,
    read_at: internal,
    ...changed,
  },
  'people.reference_answer': {
    ...key,
    reference_id: internal,
    position: internal,
    question: internal,
    answer: personal,
    created_at: internal,
    updated_at: internal,
  },
} satisfies ClassificationRegistry;

const viaCandidate = {
  kind: 'join',
  column: 'candidate_id',
  table: 'people.candidate',
} as const;

/** Every row about someone reaches them through their candidate row. */
export const peopleSubjects: SubjectPathRegistry = {
  'people.candidate': { kind: 'party', column: 'person_id' },
  'people.stage_move': viaCandidate,
  'people.sheet': viaCandidate,
  'people.slot': viaCandidate,
  'people.offer': viaCandidate,
  'people.offer_check': viaCandidate,
  'people.document': viaCandidate,
  'people.monitoring_response': viaCandidate,
  'people.notice': viaCandidate,
  'people.score': { kind: 'join', column: 'sheet_id', table: 'people.sheet' },
  'people.named_referee': viaCandidate,
  'people.reference': viaCandidate,
  'people.reference_answer': {
    kind: 'join',
    column: 'reference_id',
    table: 'people.reference',
  },
};

const setUp: ProcessingEntry = {
  purpose: 'recruitment',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};
const about = (
  ...dataCategories: ProcessingEntry['dataCategories'][number][]
): ProcessingEntry => ({
  ...setUp,
  dataSubjects: ['candidate'],
  dataCategories,
});

export const peopleProcessing: ProcessingRegistry<typeof people> = {
  'people.setting': setUp,
  'people.stage': setUp,
  'people.list_item': setUp,
  'people.vacancy': setUp,
  'people.panel_member': setUp,
  'people.criterion': setUp,
  'people.wanted_document': setUp,
  'people.question': setUp,
  'people.candidate': about('identity', 'other'),
  'people.stage_move': about('other'),
  'people.sheet': about('other'),
  'people.score': about('other'),
  'people.slot': about('other'),
  'people.offer': about('financial', 'other'),
  'people.offer_check': about('other'),
  'people.document': {
    ...about('identity', 'contact', 'other'),
    processors: ['hosting', 'backup', 'malware_scanning'],
  },
  // Explicit consent, as ADR 0032 decides.
  'people.monitoring_response': {
    ...about('other'),
    legalBasis: 'consent',
    article9Condition: 'explicit_consent',
  },
  'people.notice': { ...about('other'), processors: ['hosting', 'backup', 'email'] },
  'people.named_referee': {
    ...about('identity', 'contact', 'other'),
    dataSubjects: ['candidate', 'referee'],
  },
  'people.reference': {
    ...about('identity', 'contact', 'other'),
    dataSubjects: ['candidate', 'referee'],
    processors: ['hosting', 'backup', 'email'],
  },
  'people.reference_answer': { ...about('other'), dataSubjects: ['candidate', 'referee'] },
};
