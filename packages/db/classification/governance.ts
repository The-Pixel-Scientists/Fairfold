// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the governance schema (migrations 0163, 0164 and
// 0219, ADR 0016).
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
};
