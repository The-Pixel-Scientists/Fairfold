// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Governance's contribution to the shared warehouse (ADR 0016, #356): its
// boards, seats, meetings and who attended, decisions with their named votes
// and the organisations they were about, the delegation rules, and the
// registers of risks, policies and incidents (#394), read in the caller's
// transaction. Minutes, places, agenda notes, a decision's wording, a
// board's description, a rule's note, a risk's or an incident's wording, who
// read a policy and the whole register of interests stay behind.

import type { WarehouseContribution } from '@pixel-scientists/domain/warehouse';

import { governanceDb, type Tx } from './context.ts';

const iso = (time: Date | null): string | null => (time === null ? null : time.toISOString());

export const governanceWarehouse: WarehouseContribution<'governance', Tx> = {
  module: 'governance',
  contractVersion: 1,
  tables: {
    async governance_board(tx) {
      const rows = await governanceDb(tx)
        .selectFrom('governance.board')
        .select(['id', 'name', 'kind', 'parent_id', 'quorum', 'archived_at', 'created_at'])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        kind: row.kind,
        parent_id: row.parent_id,
        quorum: row.quorum,
        archived_at: iso(row.archived_at),
        created_at: row.created_at.toISOString(),
      }));
    },
    async governance_seat(tx) {
      return governanceDb(tx)
        .selectFrom('governance.board_member')
        .select((eb) => [
          'id',
          'board_id',
          'person_id',
          'role',
          eb.cast<string | null>('started_on', 'text').as('started_on'),
          eb.cast<string | null>('ended_on', 'text').as('ended_on'),
          eb.cast<string | null>('term_ends_on', 'text').as('term_ends_on'),
        ])
        .orderBy('board_id')
        .orderBy('id')
        .execute();
    },
    async governance_meeting(tx) {
      const rows = await governanceDb(tx)
        .selectFrom('governance.meeting')
        .select((eb) => [
          'id',
          'board_id',
          'title',
          eb.cast<string>('held_on', 'text').as('held_on'),
          'status',
          'minutes_approved_at',
        ])
        .orderBy('held_on')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        minutes_approved_at: iso(row.minutes_approved_at),
      }));
    },
    async governance_attendance(tx) {
      return governanceDb(tx)
        .selectFrom('governance.meeting_attendance as a')
        .innerJoin('governance.meeting as m', 'm.id', 'a.meeting_id')
        .select((eb) => [
          'a.id',
          'a.meeting_id',
          'm.board_id',
          eb.cast<string>('m.held_on', 'text').as('held_on'),
          'a.person_id',
          'a.status',
        ])
        .orderBy('m.held_on')
        .orderBy('a.id')
        .execute();
    },
    async governance_decision(tx) {
      return governanceDb(tx)
        .selectFrom('governance.decision_record')
        .select((eb) => [
          'id',
          'board_id',
          'meeting_id',
          'title',
          'outcome',
          eb.cast<string>('decided_on', 'text').as('decided_on'),
          'votes_for',
          'votes_against',
          'votes_abstained',
        ])
        .orderBy('decided_on')
        .orderBy('id')
        .execute();
    },
    async governance_vote(tx) {
      // Which interest a vote was checked against stays with the register.
      return governanceDb(tx)
        .selectFrom('governance.vote as v')
        .innerJoin('governance.decision_record as d', 'd.id', 'v.decision_id')
        .select((eb) => [
          'v.id',
          'v.decision_id',
          'd.board_id',
          eb.cast<string>('d.decided_on', 'text').as('decided_on'),
          'v.person_id',
          'v.choice',
        ])
        .orderBy('d.decided_on')
        .orderBy('v.id')
        .execute();
    },
    async governance_decision_organisation(tx) {
      return governanceDb(tx)
        .selectFrom('governance.decision_subject')
        .select(['id', 'decision_id', 'organisation_id'])
        .orderBy('decision_id')
        .orderBy('id')
        .execute();
    },
    async governance_delegation_rule(tx) {
      const rows = await governanceDb(tx)
        .selectFrom('governance.delegation_rule')
        .select((eb) => [
          'id',
          'duty',
          'action',
          'ceiling_minor',
          'currency',
          'approvers',
          'holder_kind',
          'holder_role',
          'holder_team_id',
          'holder_board_id',
          eb.cast<string | null>('ends_on', 'text').as('ends_on'),
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
      return rows.map((row) => ({
        ...row,
        ceiling_minor: row.ceiling_minor === null ? null : Number(row.ceiling_minor),
      }));
    },
    async governance_risk(tx) {
      return governanceDb(tx)
        .selectFrom('governance.risk')
        .select((eb) => [
          'id',
          'title',
          'category',
          'board_id',
          'response',
          'likelihood',
          'impact',
          'target_likelihood',
          'target_impact',
          eb.cast<string>('identified_on', 'text').as('identified_on'),
          eb.cast<string | null>('next_review_on', 'text').as('next_review_on'),
          eb.cast<string | null>('closed_on', 'text').as('closed_on'),
        ])
        .orderBy('identified_on')
        .orderBy('id')
        .execute();
    },
    async governance_risk_rating(tx) {
      return governanceDb(tx)
        .selectFrom('governance.risk_rating')
        .select((eb) => [
          'id',
          'risk_id',
          eb.cast<string>('rated_on', 'text').as('rated_on'),
          'likelihood',
          'impact',
        ])
        .orderBy('rated_on')
        .orderBy('id')
        .execute();
    },
    async governance_policy(tx) {
      return governanceDb(tx)
        .selectFrom('governance.policy')
        .select((eb) => [
          'id',
          'title',
          'category',
          'board_id',
          eb.cast<string | null>('next_review_on', 'text').as('next_review_on'),
          'staff_read',
          'trustees_read',
          eb.cast<string | null>('retired_on', 'text').as('retired_on'),
        ])
        .orderBy('created_at')
        .orderBy('id')
        .execute();
    },
    async governance_incident(tx) {
      return governanceDb(tx)
        .selectFrom('governance.incident')
        .select((eb) => [
          'id',
          'kind',
          'severity',
          eb.cast<string>('happened_on', 'text').as('happened_on'),
          eb.cast<string>('reported_on', 'text').as('reported_on'),
          'risk_id',
          eb.cast<string | null>('closed_on', 'text').as('closed_on'),
        ])
        .orderBy('happened_on')
        .orderBy('id')
        .execute();
    },
  },
};
