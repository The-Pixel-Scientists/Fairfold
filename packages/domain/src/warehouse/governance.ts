// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Governance module's own warehouse tables (ADR 0016, ADR 0053): its
// boards and the other groups that decide, who sat on them, their meetings
// and who attended, the decisions they recorded with how each member voted,
// the organisations a decision was about, and the rules for who may approve
// what. So Reporting can say how often each board met, how well its meetings
// were attended and how its decisions fell, as a charity's annual report
// asks.
//
// Only ids, codes, counts, amounts, dates and the tenant's own words for its
// structure go, each internal in the classification map. A board's
// description, a meeting's place and minutes, an agenda item's notes, a
// decision's wording and a rule's note stay behind: they are free text that
// names people. Nothing goes from the register of interests, nor which vote
// was checked against an interest: that register's every reading is audited.
// A person is their party id, which joins to `person`, and no name goes.
//
// Attendance and votes carry their board and day beside their meeting or
// decision, so a report can count them by board or by year without a join.

import { column, nullable, type WarehouseTable } from './model.ts';

export const governanceTables = {
  governance_board: {
    module: 'governance',
    rows: 'Every board, committee, panel or other group that decides, archived ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'governance.board.id'),
      name: column('text', 'governance.board.name'),
      // The organisation's own word for the kind of group, such as Committee.
      kind: column('text', 'governance.board.kind'),
      // The group it reports to; null for one that reports to none.
      parent_id: nullable('uuid', 'governance.board.parent_id'),
      quorum: nullable('integer', 'governance.board.quorum'),
      archived_at: nullable('timestamptz', 'governance.board.archived_at'),
      created_at: column('timestamptz', 'governance.board.created_at'),
    },
  },
  governance_seat: {
    module: 'governance',
    rows: 'Every seat on a group: a person, their role and their term, ended ones included.',
    key: 'id',
    columns: {
      id: column('uuid', 'governance.board_member.id'),
      board_id: column('uuid', 'governance.board_member.board_id'),
      person_id: column('uuid', 'governance.board_member.person_id'),
      // The organisation's own word for the position, such as Chair.
      role: column('text', 'governance.board_member.role'),
      started_on: nullable('date', 'governance.board_member.started_on'),
      ended_on: nullable('date', 'governance.board_member.ended_on'),
      term_ends_on: nullable('date', 'governance.board_member.term_ends_on'),
    },
  },
  governance_meeting: {
    module: 'governance',
    rows: 'Every meeting of every group, cancelled ones included, without its place or minutes.',
    key: 'id',
    columns: {
      id: column('uuid', 'governance.meeting.id'),
      board_id: column('uuid', 'governance.meeting.board_id'),
      title: column('text', 'governance.meeting.title'),
      held_on: column('date', 'governance.meeting.held_on'),
      // planned, held or cancelled.
      status: column('text', 'governance.meeting.status'),
      // When its minutes were approved; null while they are a draft.
      minutes_approved_at: nullable('timestamptz', 'governance.meeting.minutes_approved_at'),
    },
  },
  governance_attendance: {
    module: 'governance',
    rows: "Each person recorded at a meeting, present or not, with the meeting's group and day.",
    key: 'id',
    columns: {
      id: column('uuid', 'governance.meeting_attendance.id'),
      meeting_id: column('uuid', 'governance.meeting_attendance.meeting_id'),
      board_id: column('uuid', 'governance.meeting.board_id'),
      held_on: column('date', 'governance.meeting.held_on'),
      person_id: column('uuid', 'governance.meeting_attendance.person_id'),
      // present, apologies or absent.
      status: column('text', 'governance.meeting_attendance.status'),
    },
  },
  governance_decision: {
    module: 'governance',
    rows: 'Every decision a group recorded, in a meeting or outside one, without its wording.',
    key: 'id',
    columns: {
      id: column('uuid', 'governance.decision_record.id'),
      board_id: column('uuid', 'governance.decision_record.board_id'),
      // Null for a decision recorded outside a meeting.
      meeting_id: nullable('uuid', 'governance.decision_record.meeting_id'),
      title: column('text', 'governance.decision_record.title'),
      // The outcome in the organisation's own words, such as Approved.
      outcome: column('text', 'governance.decision_record.outcome'),
      decided_on: column('date', 'governance.decision_record.decided_on'),
      // The count, given or worked out from named votes; all three null where no vote was taken.
      votes_for: nullable('integer', 'governance.decision_record.votes_for'),
      votes_against: nullable('integer', 'governance.decision_record.votes_against'),
      votes_abstained: nullable('integer', 'governance.decision_record.votes_abstained'),
    },
  },
  governance_vote: {
    module: 'governance',
    rows: "Each named vote on a decision, with the decision's group and day.",
    key: 'id',
    columns: {
      id: column('uuid', 'governance.vote.id'),
      decision_id: column('uuid', 'governance.vote.decision_id'),
      board_id: column('uuid', 'governance.decision_record.board_id'),
      decided_on: column('date', 'governance.decision_record.decided_on'),
      person_id: column('uuid', 'governance.vote.person_id'),
      // for, against, abstained or recused (took no part).
      choice: column('text', 'governance.vote.choice'),
    },
  },
  governance_decision_organisation: {
    module: 'governance',
    rows: 'Each organisation a decision was about, such as an applicant.',
    key: 'id',
    columns: {
      id: column('uuid', 'governance.decision_subject.id'),
      decision_id: column('uuid', 'governance.decision_subject.decision_id'),
      organisation_id: column('uuid', 'governance.decision_subject.organisation_id'),
    },
  },
  governance_delegation_rule: {
    module: 'governance',
    rows: 'Every rule for who may approve what, lapsed ones included, without its note.',
    key: 'id',
    columns: {
      id: column('uuid', 'governance.delegation_rule.id'),
      duty: column('text', 'governance.delegation_rule.duty'),
      // The approval it governs: award, payment, payment_details or variation; null for a duty alone.
      action: nullable('text', 'governance.delegation_rule.action'),
      // Null for any amount.
      ceiling_minor: nullable('bigint', 'governance.delegation_rule.ceiling_minor'),
      currency: column('text', 'governance.delegation_rule.currency'),
      approvers: column('integer', 'governance.delegation_rule.approvers'),
      // role, team or board, with the one that holds it.
      holder_kind: column('text', 'governance.delegation_rule.holder_kind'),
      holder_role: nullable('text', 'governance.delegation_rule.holder_role'),
      holder_team_id: nullable('uuid', 'governance.delegation_rule.holder_team_id'),
      holder_board_id: nullable('uuid', 'governance.delegation_rule.holder_board_id'),
      ends_on: nullable('date', 'governance.delegation_rule.ends_on'),
    },
  },
} as const satisfies Record<string, WarehouseTable>;
