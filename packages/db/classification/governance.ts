// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Field classification for the governance schema (migration 0163, ADR 0016).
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
// access, erasure and export skip them on purpose. The register of
// interests, which is about a person, comes with its own tables.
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
    archived_at: internal,
    ...changed,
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
    ...changed,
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
  'governance.agenda_item': business,
  'governance.decision_record': business,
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
  'governance.agenda_item': record(true),
  'governance.decision_record': record(true),
  'governance.delegation_rule': record(false),
};
