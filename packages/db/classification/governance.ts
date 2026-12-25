// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the governance schema (migrations 0163, 0164,
// 0219, 0417 and 0471, ADR 0016).
// governance holds a tenant's boards and the other groups that decide, their
// meetings and agendas, the decisions they record, and the rules for who may
// approve what. Ids, codes, counts, amounts, dates and times are internal,
// as are member ids, as elsewhere in the map. So are names, kinds, titles,
// outcomes and a rule's duty and note: the tenant's words for its own
// structure, which the screens ask to be kept free of people's names.
//
// A board's description, a meeting's place and minutes, an agenda item's
// notes and a decision's wording are personal: minutes routinely say who
// attended and who said what. No column links a row to a party, so each of
// those tables is marked as about no person and keeps its classes; subject
// access, erasure and export skip them on purpose.
//
// A seat on a board, a declared interest and a vote each name a person in
// person_id, so subject access finds them and a merge moves them. A seat's
// role is the tenant's word for a position, and its dates and a vote's
// choice are the board's record: internal, as codes and dates are elsewhere
// in the map. An interest's nature and summary are about the person, so
// they are personal, and on erasure both become 'erased'. A seat and a vote
// stay as the record of how the board was made up and decided, about a
// party that no longer names anyone.
//
// A decision may name the organisations it is about, and an interest the
// organisation it is in, so votes are checked against declared interests
// (migration 0219). Those links, a group's conflict rule and the interest a
// vote was checked against are ids and codes: internal. A decision's
// organisations name a party, so that table's subject path is the
// organisation, which a merge moves.
//
// The registers (migration 0417) follow the same lines. The names of risks and
// policies are the tenant's own words and internal; what is written about a
// risk, a policy's wording and everything written about an incident, its
// title and who was told included, are personal, since they may name
// someone. A confirmation of interests and access to the trustees' pages
// name a person. The address an invitation went to goes when it is taken up
// or ended, and its link is kept only as a hash. Who read a policy names an
// account, as other records of what members did.
//
// A proposal put to a group between meetings (migration 0471) is as a decision
// is: its title is internal and its wording personal. An answer is as a vote
// is. What somebody says about a proposal is personal, and where it was a
// member of the group it names them, and becomes 'erased' with them.
//
// Every row is kept for the tenant's lifetime: minutes and decisions are the
// organisation's record of how it was governed.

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

export const governance = {
  'governance.board': {
    ...key,
    name: internal,
    kind: internal,
    parent_id: internal,
    description: personal,
    quorum: internal,
    conflict_rule: internal,
    archived_at: internal,
    ...changed,
  },
  'governance.meeting_task': {
    tenant_id: internal,
    id: internal,
    task_id: internal,
    meeting_id: internal,
  },
  'governance.meeting': {
    ...key,
    board_id: internal,
    title: internal,
    held_on: internal,
    location: personal,
    status: internal,
    minutes: personal,
    minutes_approved_at: internal,
    minutes_approved_by: internal,
    ...changed,
  },
  'governance.agenda_item': {
    ...key,
    meeting_id: internal,
    position: internal,
    title: internal,
    notes: personal,
    created_at: internal,
  },
  'governance.decision_record': {
    ...key,
    board_id: internal,
    meeting_id: internal,
    title: internal,
    body: personal,
    outcome: internal,
    decided_on: internal,
    votes_for: internal,
    votes_against: internal,
    votes_abstained: internal,
    ...changed,
  },
  'governance.delegation_rule': {
    ...key,
    duty: internal,
    action: internal,
    ceiling_minor: internal,
    currency: internal,
    approvers: internal,
    holder_kind: internal,
    holder_role: internal,
    holder_team_id: internal,
    holder_board_id: internal,
    note: internal,
    ends_on: internal,
    ...changed,
  },
  'governance.board_member': {
    ...key,
    board_id: internal,
    person_id: internal,
    role: internal,
    started_on: internal,
    ended_on: internal,
    term_ends_on: internal,
    ...changed,
  },
  // Who was at a meeting, as a vote records who decided (migration 0308).
  'governance.meeting_attendance': {
    ...key,
    meeting_id: internal,
    person_id: internal,
    status: internal,
    recorded_by: internal,
    created_at: internal,
  },
  'governance.declared_interest': {
    ...key,
    person_id: internal,
    nature: personal,
    summary: personal,
    declared_on: internal,
    ended_on: internal,
    organisation_id: internal,
    ...changed,
  },
  'governance.vote': {
    ...key,
    decision_id: internal,
    person_id: internal,
    choice: internal,
    created_at: internal,
    conflict_interest_id: internal,
  },
  'governance.decision_subject': {
    ...key,
    decision_id: internal,
    organisation_id: internal,
    created_at: internal,
  },
  'governance.register_setting': {
    ...key,
    likelihood_words: internal,
    impact_words: internal,
    severity_words: internal,
    medium_from: internal,
    high_from: internal,
    risk_categories: internal,
    policy_categories: internal,
    incident_kinds: internal,
    risk_review_months: internal,
    policy_review_months: internal,
    interests_months: internal,
    review_conflict_rule: internal,
    created_at: internal,
    updated_at: internal,
    updated_by: internal,
  },
  'governance.risk': {
    ...key,
    title: internal,
    description: personal,
    category: internal,
    owner_id: internal,
    board_id: internal,
    response: internal,
    controls: personal,
    likelihood: internal,
    impact: internal,
    target_likelihood: internal,
    target_impact: internal,
    identified_on: internal,
    next_review_on: internal,
    closed_on: internal,
    closed_reason: personal,
    ...changed,
  },
  'governance.risk_rating': {
    ...key,
    risk_id: internal,
    rated_on: internal,
    likelihood: internal,
    impact: internal,
    note: personal,
    created_at: internal,
    rated_by: internal,
  },
  'governance.risk_task': { ...key, task_id: internal, risk_id: internal },
  'governance.policy': {
    ...key,
    title: internal,
    summary: internal,
    category: internal,
    owner_id: internal,
    board_id: internal,
    review_months: internal,
    next_review_on: internal,
    staff_read: internal,
    trustees_read: internal,
    retired_on: internal,
    ...changed,
  },
  'governance.policy_version': {
    ...key,
    policy_id: internal,
    number: internal,
    body: personal,
    file_id: internal,
    change_note: personal,
    approved_at: internal,
    approved_by: internal,
    approved_on: internal,
    effective_on: internal,
    decision_id: internal,
    ...changed,
  },
  'governance.policy_reading': {
    ...key,
    policy_version_id: internal,
    membership_id: internal,
    created_at: internal,
  },
  'governance.incident': {
    ...key,
    title: personal,
    kind: internal,
    severity: internal,
    happened_on: internal,
    reported_on: internal,
    description: personal,
    done: personal,
    lessons: personal,
    owner_id: internal,
    risk_id: internal,
    closed_on: internal,
    ...changed,
  },
  'governance.incident_notice': {
    ...key,
    incident_id: internal,
    told: personal,
    told_on: internal,
    reference: internal,
    created_at: internal,
    created_by: internal,
  },
  'governance.incident_task': { ...key, task_id: internal, incident_id: internal },
  'governance.interest_confirmation': {
    ...key,
    person_id: internal,
    confirmed_on: internal,
    created_at: internal,
    confirmed_by: internal,
  },
  'governance.trustee_access': {
    ...key,
    person_id: internal,
    status: internal,
    email: personal,
    token_hash: personal,
    expires_at: internal,
    membership_id: internal,
    accepted_at: internal,
    ended_at: internal,
    ...changed,
  },
  'governance.proposal': {
    ...key,
    board_id: internal,
    title: internal,
    body: personal,
    closes_on: internal,
    status: internal,
    decision_id: internal,
    reminded_on: internal,
    ...changed,
  },
  'governance.proposal_subject': {
    ...key,
    proposal_id: internal,
    organisation_id: internal,
    created_at: internal,
  },
  'governance.proposal_answer': {
    ...key,
    proposal_id: internal,
    person_id: internal,
    choice: internal,
    conflict_interest_id: internal,
    created_at: internal,
    updated_at: internal,
  },
  'governance.proposal_comment': {
    ...key,
    proposal_id: internal,
    person_id: internal,
    body: personal,
    created_at: internal,
    created_by: internal,
  },
  'governance.meeting_comment': {
    ...key,
    meeting_id: internal,
    person_id: internal,
    body: personal,
    created_at: internal,
    created_by: internal,
  },
} satisfies ClassificationRegistry;

const business = {
  kind: 'none',
  reason:
    "It records a group's business, not a person, and links to no party, though its text may name who took part.",
} as const;

export const governanceSubjects: SubjectPathRegistry = {
  'governance.board': business,
  'governance.meeting': business,
  'governance.meeting_task': business,
  'governance.agenda_item': business,
  'governance.decision_record': business,
  'governance.decision_subject': { kind: 'party', column: 'organisation_id' },
  'governance.board_member': { kind: 'party', column: 'person_id' },
  'governance.declared_interest': { kind: 'party', column: 'person_id' },
  'governance.vote': { kind: 'party', column: 'person_id' },
  'governance.meeting_attendance': { kind: 'party', column: 'person_id' },
  'governance.risk': business,
  'governance.risk_rating': business,
  'governance.risk_task': business,
  'governance.policy': business,
  'governance.policy_version': business,
  'governance.incident': business,
  'governance.incident_notice': business,
  'governance.incident_task': business,
  'governance.policy_reading': {
    kind: 'join',
    column: 'membership_id',
    table: 'app.membership',
  },
  'governance.interest_confirmation': { kind: 'party', column: 'person_id' },
  'governance.trustee_access': { kind: 'party', column: 'person_id' },
  'governance.proposal': business,
  'governance.proposal_subject': { kind: 'party', column: 'organisation_id' },
  'governance.proposal_answer': { kind: 'party', column: 'person_id' },
  'governance.proposal_comment': { kind: 'party', column: 'person_id' },
  'governance.meeting_comment': { kind: 'party', column: 'person_id' },
};

/** `staff_member` stands for the tenant's own people, trustees and committee members included. */
const record = (named: boolean): ProcessingEntry => ({
  purpose: 'tenant_administration',
  legalBasis: 'legitimate_interests',
  processors: ['hosting', 'backup'],
  dataSubjects: named ? ['staff_member'] : [],
  dataCategories: named ? ['identity', 'other'] : [],
});

export const governanceProcessing: ProcessingRegistry<typeof governance> = {
  'governance.board': record(true),
  'governance.meeting': record(true),
  'governance.meeting_task': record(false),
  'governance.agenda_item': record(true),
  'governance.decision_record': record(true),
  'governance.delegation_rule': record(false),
  'governance.board_member': record(true),
  'governance.declared_interest': record(true),
  'governance.vote': record(true),
  'governance.meeting_attendance': record(true),
  'governance.decision_subject': record(false),
  'governance.register_setting': record(false),
  'governance.risk': record(true),
  'governance.risk_rating': record(true),
  'governance.risk_task': record(false),
  'governance.policy': record(false),
  'governance.policy_version': record(true),
  'governance.policy_reading': record(true),
  'governance.incident': record(true),
  'governance.incident_notice': record(true),
  'governance.incident_task': record(false),
  'governance.interest_confirmation': record(true),
  'governance.trustee_access': record(true),
  'governance.proposal': record(true),
  'governance.proposal_subject': record(false),
  'governance.proposal_answer': record(true),
  'governance.proposal_comment': record(true),
  'governance.meeting_comment': record(true),
};
