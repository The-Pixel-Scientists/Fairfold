// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the finder schema (migrations 0442, 0443 and
// 0461, ADR 0016, ADR 0087). A bid is the organisation's own account of its work and
// its money, written for a funder to read, so every column is internal. The
// words of a bid, an answer, a note or a funder's feedback must not name the
// people the organisation helps; the screens say so beside each box.
//
// The one person here is somebody at a funder, held as a link to the shared
// record, where their name and address are classified. Erasing them there
// takes the row away.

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

const key = { tenant_id: internal, id: internal } as const;
const added = { created_at: internal, created_by: internal } as const;
const changed = { ...added, updated_at: internal, updated_by: internal } as const;

export const finder = {
  'finder.setting': {
    ...key,
    sign_off: internal,
    sign_off_over_minor: internal,
    closing_days: internal,
    report_days: internal,
    looking_for: internal,
    looking_in: internal,
    remind_days: internal,
    remind_again_days: internal,
    ...changed,
  },
  'finder.stage': {
    ...key,
    name: internal,
    kind: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'finder.choice': {
    ...key,
    list: internal,
    name: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'finder.fit_question': {
    ...key,
    question: internal,
    guidance: internal,
    weight: internal,
    must: internal,
    position: internal,
    archived_at: internal,
    ...changed,
  },
  'finder.funder': {
    ...key,
    name: internal,
    website: internal,
    about: internal,
    open_funder_id: internal,
    organisation_id: internal,
    owner_id: internal,
    archived_at: internal,
    ...changed,
  },
  'finder.funder_contact': {
    ...key,
    funder_id: internal,
    person_id: internal,
    role: internal,
    is_main: internal,
    ...changed,
  },
  'finder.fund': {
    ...key,
    funder_id: internal,
    name: internal,
    about: internal,
    link: internal,
    currency: internal,
    smallest_minor: internal,
    largest_minor: internal,
    opens_on: internal,
    closes_on: internal,
    decision_on: internal,
    archived_at: internal,
    ...changed,
  },
  'finder.fit_check': {
    ...key,
    fund_id: internal,
    answers: internal,
    score: internal,
    ruled_out: internal,
    decision: internal,
    note: internal,
    ...added,
  },
  'finder.answer': {
    ...key,
    title: internal,
    topic_id: internal,
    topic_list: internal,
    review_on: internal,
    archived_at: internal,
    ...changed,
  },
  'finder.answer_version': {
    ...key,
    answer_id: internal,
    number: internal,
    body: internal,
    ...added,
  },
  'finder.bid': {
    ...key,
    title: internal,
    funder_id: internal,
    fund_id: internal,
    stage_id: internal,
    state: internal,
    owner_id: internal,
    summary: internal,
    currency: internal,
    asked_minor: internal,
    starts_on: internal,
    ends_on: internal,
    deadline_on: internal,
    expected_on: internal,
    sent_on: internal,
    decided_on: internal,
    awarded_minor: internal,
    reason_id: internal,
    reason_list: internal,
    feedback: internal,
    learned: internal,
    questions_changed_at: internal,
    ...changed,
  },
  'finder.bid_question': {
    ...key,
    bid_id: internal,
    position: internal,
    question: internal,
    limit_kind: internal,
    limit_count: internal,
    answer: internal,
    ready: internal,
    answer_version_id: internal,
    ...changed,
  },
  'finder.budget_line': {
    ...key,
    bid_id: internal,
    position: internal,
    heading_id: internal,
    heading_list: internal,
    what: internal,
    year: internal,
    paid_by: internal,
    amount_minor: internal,
    ...added,
  },
  'finder.bid_note': {
    ...key,
    bid_id: internal,
    body: internal,
    ...added,
  },
  'finder.bid_task': {
    ...key,
    task_id: internal,
    bid_id: internal,
  },
  'finder.bid_file': {
    ...key,
    bid_id: internal,
    file_id: internal,
    what: internal,
    removed_at: internal,
    ...changed,
  },
  'finder.bid_report': {
    ...key,
    bid_id: internal,
    name: internal,
    due_on: internal,
    sent_on: internal,
    ...changed,
  },
  'finder.reminder': {
    ...key,
    bid_id: internal,
    report_id: internal,
    step: internal,
    due_on: internal,
    recipient_membership_id: internal,
    status: internal,
    outcome_code: internal,
    created_at: internal,
    updated_at: internal,
  },
  'finder.bid_approval': {
    ...key,
    bid_id: internal,
    approval_request_id: internal,
    definition_key: internal,
    step_id: internal,
    put_forward: internal,
  },
} satisfies ClassificationRegistry;

export const finderSubjects: SubjectPathRegistry = {
  'finder.funder_contact': { kind: 'party', column: 'person_id' },
};

/** Raising money for the organisation's own work, from funders. */
const raising: ProcessingEntry = {
  purpose: 'tenant_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: [],
  dataCategories: [],
};

export const finderProcessing: ProcessingRegistry<typeof finder> = {
  'finder.setting': raising,
  'finder.stage': raising,
  'finder.choice': raising,
  'finder.fit_question': raising,
  'finder.funder': raising,
  'finder.funder_contact': {
    ...raising,
    dataSubjects: ['applicant_contact'],
    dataCategories: ['other'],
  },
  'finder.fund': raising,
  'finder.fit_check': raising,
  'finder.answer': raising,
  'finder.answer_version': raising,
  'finder.bid': raising,
  'finder.bid_question': raising,
  'finder.budget_line': raising,
  'finder.bid_note': raising,
  'finder.bid_task': raising,
  'finder.bid_file': raising,
  'finder.bid_report': raising,
  'finder.reminder': raising,
  'finder.bid_approval': raising,
};
