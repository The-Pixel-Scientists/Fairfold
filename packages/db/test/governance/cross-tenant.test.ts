// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every governance table (architecture rule 2), and
// each composite foreign key refusing another tenant's membership, board,
// meeting, decision or person.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import { addOrganisation, addPerson } from '../party/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  accessRow,
  addGovernanceParts,
  agendaItemRow,
  answerRow,
  attendanceRow,
  boardRow,
  commentRow,
  confirmationRow,
  decisionRow,
  incidentRow,
  insertOutcome,
  interestRow,
  meetingCommentRow,
  meetingRow,
  noticeRow,
  policyRow,
  proposalRow,
  ratingRow,
  riskRow,
  ruleRow,
  seatRow,
  settingRow,
  versionRow,
  voteRow,
  type GovernanceParts,
} from './fixtures.ts';

const addProposal = async (client: pg.ClientBase, tenant: TestTenant) => {
  const parts = await addGovernanceParts(client, tenant);
  return {
    member: parts.member,
    proposal: await insertRow(client, 'governance.proposal', proposalRow(tenant, parts)),
  };
};

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'governance.board': async (client, tenant) => boardRow(tenant, await addMember(client, tenant)),
  'governance.meeting': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const board = await insertRow(client, 'governance.board', boardRow(tenant, member));
    return meetingRow(tenant, { member, board });
  },
  'governance.agenda_item': async (client, tenant) =>
    agendaItemRow(tenant, (await addGovernanceParts(client, tenant)).meeting),
  'governance.decision_record': async (client, tenant) =>
    decisionRow(tenant, await addGovernanceParts(client, tenant)),
  'governance.delegation_rule': async (client, tenant) =>
    ruleRow(tenant, await addMember(client, tenant)),
  'governance.meeting_attendance': async (client, tenant) =>
    attendanceRow(
      tenant,
      await addGovernanceParts(client, tenant),
      await addPerson(client, tenant),
    ),
  'governance.board_member': async (client, tenant) =>
    seatRow(tenant, await addGovernanceParts(client, tenant), await addPerson(client, tenant)),
  'governance.declared_interest': async (client, tenant) =>
    interestRow(tenant, await addMember(client, tenant), await addPerson(client, tenant)),
  'governance.vote': async (client, tenant) => {
    const parts = await addGovernanceParts(client, tenant);
    const decision = await insertRow(
      client,
      'governance.decision_record',
      decisionRow(tenant, parts),
    );
    return voteRow(tenant, decision, await addPerson(client, tenant));
  },
  'governance.decision_subject': async (client, tenant) => {
    const parts = await addGovernanceParts(client, tenant);
    return {
      tenant_id: tenant.id,
      decision_id: await insertRow(
        client,
        'governance.decision_record',
        decisionRow(tenant, parts),
      ),
      organisation_id: await addOrganisation(client, tenant),
    };
  },
  'governance.register_setting': async (client, tenant) =>
    settingRow(tenant, await addMember(client, tenant)),
  'governance.risk': async (client, tenant) => riskRow(tenant, await addMember(client, tenant)),
  'governance.risk_rating': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return ratingRow(
      tenant,
      member,
      await insertRow(client, 'governance.risk', riskRow(tenant, member)),
    );
  },
  'governance.policy': async (client, tenant) => policyRow(tenant, await addMember(client, tenant)),
  'governance.policy_version': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return versionRow(
      tenant,
      member,
      await insertRow(client, 'governance.policy', policyRow(tenant, member)),
    );
  },
  'governance.policy_reading': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const policy = await insertRow(client, 'governance.policy', policyRow(tenant, member));
    return {
      tenant_id: tenant.id,
      policy_version_id: await insertRow(
        client,
        'governance.policy_version',
        versionRow(tenant, member, policy),
      ),
      membership_id: member,
    };
  },
  'governance.incident': async (client, tenant) =>
    incidentRow(tenant, await addMember(client, tenant)),
  'governance.incident_notice': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return noticeRow(
      tenant,
      member,
      await insertRow(client, 'governance.incident', incidentRow(tenant, member)),
    );
  },
  'governance.interest_confirmation': async (client, tenant) =>
    confirmationRow(tenant, await addMember(client, tenant), await addPerson(client, tenant)),
  'governance.trustee_access': async (client, tenant) =>
    accessRow(tenant, await addMember(client, tenant), await addPerson(client, tenant)),
  'governance.proposal': async (client, tenant) =>
    proposalRow(tenant, await addGovernanceParts(client, tenant)),
  'governance.proposal_subject': async (client, tenant) => ({
    tenant_id: tenant.id,
    proposal_id: (await addProposal(client, tenant)).proposal,
    organisation_id: await addOrganisation(client, tenant),
  }),
  'governance.proposal_answer': async (client, tenant) =>
    answerRow(
      tenant,
      (await addProposal(client, tenant)).proposal,
      await addPerson(client, tenant),
    ),
  'governance.proposal_comment': async (client, tenant) => {
    const { member, proposal } = await addProposal(client, tenant);
    return commentRow(tenant, member, proposal, await addPerson(client, tenant));
  },
  'governance.meeting_comment': async (client, tenant) =>
    meetingCommentRow(
      tenant,
      await addGovernanceParts(client, tenant),
      await addPerson(client, tenant),
    ),
};

describe('governance cross-tenant denial', { timeout: 120_000 }, () => {
  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(table, FACTORIES[table] as RowFactory),
  );
});

describe('governance foreign keys across tenants', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: GovernanceParts;
  let other: GovernanceParts;
  let ownPerson: string;
  let otherPerson: string;
  let ownDecision: string;
  let otherDecision: string;
  let ownProposal: string;
  let otherProposal: string;

  beforeAll(async () => {
    const add = (tenant: TestTenant) =>
      asMigratorIn(tenant.id, async (client) => {
        const parts = await addGovernanceParts(client, tenant);
        const person = await addPerson(client, tenant);
        const decision = await insertRow(
          client,
          'governance.decision_record',
          decisionRow(tenant, parts),
        );
        const proposal = await insertRow(client, 'governance.proposal', proposalRow(tenant, parts));
        return { parts, person, decision, proposal };
      });
    a = await createTestTenant();
    ({
      parts: own,
      person: ownPerson,
      decision: ownDecision,
      proposal: ownProposal,
    } = await add(a));
    ({
      parts: other,
      person: otherPerson,
      decision: otherDecision,
      proposal: otherProposal,
    } = await add(await createTestTenant()));
  });

  const cases = (): [string, string, Row][] => [
    ['membership', 'governance.board', boardRow(a, other.member)],
    ['board', 'governance.board', boardRow(a, own.member, { parent_id: other.board })],
    ['board', 'governance.meeting', meetingRow(a, { ...own, board: other.board })],
    ['meeting', 'governance.agenda_item', agendaItemRow(a, other.meeting)],
    ['meeting', 'governance.decision_record', decisionRow(a, { ...own, meeting: other.meeting })],
    [
      'board',
      'governance.delegation_rule',
      ruleRow(a, own.member, {
        holder_kind: 'board',
        holder_role: null,
        holder_board_id: other.board,
      }),
    ],
    ['board', 'governance.board_member', seatRow(a, { ...own, board: other.board }, ownPerson)],
    ['person', 'governance.board_member', seatRow(a, own, otherPerson)],
    ['person', 'governance.declared_interest', interestRow(a, own.member, otherPerson)],
    ['decision', 'governance.vote', voteRow(a, otherDecision, ownPerson)],
    ['person', 'governance.vote', voteRow(a, ownDecision, otherPerson)],
    ['board', 'governance.risk', riskRow(a, own.member, { board_id: other.board })],
    ['owner', 'governance.risk', riskRow(a, own.member, { owner_id: other.member })],
    ['board', 'governance.policy', policyRow(a, own.member, { board_id: other.board })],
    ['owner', 'governance.incident', incidentRow(a, own.member, { owner_id: other.member })],
    ['person', 'governance.interest_confirmation', confirmationRow(a, own.member, otherPerson)],
    ['person', 'governance.trustee_access', accessRow(a, own.member, otherPerson)],
    ['board', 'governance.proposal', proposalRow(a, { ...own, board: other.board })],
    ['person', 'governance.proposal_answer', answerRow(a, ownProposal, otherPerson)],
    ['proposal', 'governance.proposal_answer', answerRow(a, otherProposal, ownPerson)],
    ['person', 'governance.proposal_comment', commentRow(a, own.member, ownProposal, otherPerson)],
    ['person', 'governance.meeting_comment', meetingCommentRow(a, own, otherPerson)],
    [
      'meeting',
      'governance.meeting_comment',
      meetingCommentRow(a, { ...own, meeting: other.meeting }, ownPerson),
    ],
  ];

  it('refuse each reference to another tenant', async () => {
    for (const [kind, table, row] of cases()) {
      expect(await insertOutcome('app_api', a, table, row), `${table} with B's ${kind}`).toBe(
        '23503',
      );
    }
  });
});
