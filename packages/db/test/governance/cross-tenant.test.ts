// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every governance table (architecture rule 2), and
// each composite foreign key refusing another tenant's membership, board or
// meeting.

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory } from '../cross-tenant.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  addGovernanceParts,
  agendaItemRow,
  boardRow,
  decisionRow,
  insertOutcome,
  meetingRow,
  ruleRow,
  type GovernanceParts,
} from './fixtures.ts';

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

  beforeAll(async () => {
    const add = (tenant: TestTenant) =>
      asMigratorIn(tenant.id, (client) => addGovernanceParts(client, tenant));
    a = await createTestTenant();
    own = await add(a);
    other = await add(await createTestTenant());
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
  ];

  it('refuse each reference to another tenant', async () => {
    for (const [kind, table, row] of cases()) {
      expect(await insertOutcome('app_api', a, table, row), `${table} with B's ${kind}`).toBe(
        '23503',
      );
    }
  });
});
