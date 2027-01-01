// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Cross-tenant denial for every Case Management table (architecture rule 2),
// and each composite foreign key refusing another tenant's service, client,
// team or outcome parts. The service is open to everyone, so the tenant
// alone decides; reach.test.ts covers who may open a case.

import { randomUUID } from 'node:crypto';

import { beforeAll, describe, expect, it } from 'vitest';

import { expectCrossTenantDenial, type RowFactory, type RowInserter } from '../cross-tenant.ts';
import { insertOutcome } from '../governance/fixtures.ts';
import { addFile } from '../grants/application-fixtures.ts';
import { teamRow } from '../teams/fixtures.ts';
import {
  addMember,
  asMigratorIn,
  createTestTenant,
  insertRow,
  type Row,
  type TestTenant,
} from '../tenants.ts';
import {
  AGREED,
  addCaseParts,
  addVersion,
  caseRow,
  childRow,
  clientRow,
  serviceRow,
  type CaseParts,
} from './fixtures.ts';

const onCase =
  (row: (tenant: TestTenant, parts: CaseParts) => Row): RowFactory =>
  async (client, tenant) =>
    row(tenant, await addCaseParts(client, tenant));

const FACTORIES: Readonly<Record<string, RowFactory>> = {
  'cases.setting': async (client, tenant) => ({
    tenant_id: tenant.id,
    lists: '{}',
    updated_by: await addMember(client, tenant),
  }),
  'cases.service': async (client, tenant) => serviceRow(tenant, await addMember(client, tenant)),
  'cases.assessment_form': async (client, tenant) => {
    const member = await addMember(client, tenant);
    return {
      tenant_id: tenant.id,
      name: `Synthetic ${member.slice(0, 8)}`,
      created_by: member,
      updated_by: member,
    };
  },
  'cases.assessment_version': async (client, tenant) => {
    const member = await addMember(client, tenant);
    const form = await insertRow(client, 'cases.assessment_form', {
      tenant_id: tenant.id,
      name: `Synthetic ${member.slice(0, 8)}`,
      created_by: member,
      updated_by: member,
    });
    return {
      tenant_id: tenant.id,
      form_id: form,
      version: 1,
      definition: '{}',
      updated_by: member,
    };
  },
  'cases.client': async (client, tenant) =>
    clientRow(tenant, await addMember(client, tenant), AGREED),
  'cases.case': onCase((tenant, parts) => caseRow(tenant, parts)),
  'cases.taken_response': (_client, tenant) =>
    Promise.resolve({ tenant_id: tenant.id, form_response_id: randomUUID() }),
  'cases.case_access': onCase((tenant, parts) => childRow.access(tenant, parts)),
  'cases.case_event': onCase((tenant, parts) => childRow.event(tenant, parts)),
  'cases.assessment': async (client, tenant) => {
    const parts = await addCaseParts(client, tenant);
    return {
      tenant_id: tenant.id,
      case_id: parts.caseId,
      version_id: await addVersion(client, tenant, parts.member),
      done_on: '2026-11-04',
      created_by: parts.member,
      updated_by: parts.member,
    };
  },
  'cases.goal': onCase((tenant, parts) => childRow.goal(tenant, parts)),
  'cases.action': async (client, tenant) => {
    const parts = await addCaseParts(client, tenant);
    const goal = await insertRow(client, 'cases.goal', childRow.goal(tenant, parts));
    return childRow.action(tenant, parts, goal);
  },
  'cases.contact': onCase((tenant, parts) => childRow.contact(tenant, parts)),
  'cases.appointment': onCase((tenant, parts) => childRow.appointment(tenant, parts)),
  'cases.appointment_reminder': async (client, tenant) => {
    const parts = await addCaseParts(client, tenant);
    const appointment = childRow.appointment(tenant, parts);
    return {
      tenant_id: tenant.id,
      case_id: parts.caseId,
      appointment_id: await insertRow(client, 'cases.appointment', appointment),
      starts_at: appointment['starts_at'],
    };
  },
  'cases.document': async (client, tenant) => {
    const parts = await addCaseParts(client, tenant);
    return {
      tenant_id: tenant.id,
      case_id: parts.caseId,
      file_id: await addFile(client, tenant, parts.member),
      title: 'A synthetic letter',
      kind: 'letter',
      created_by: parts.member,
    };
  },
  'cases.flag': onCase((tenant, parts) => childRow.flag(tenant, parts)),
  'cases.outcome': onCase((tenant, parts) => childRow.outcome(tenant, parts)),
  'cases.earlier_flag': async (client, tenant) => {
    const parts = await addCaseParts(client, tenant);
    return {
      tenant_id: tenant.id,
      case_id: parts.caseId,
      flag_id: await insertRow(client, 'cases.flag', childRow.flag(tenant, parts)),
      kind: 'home_visits',
      level: 'serious',
      detail: 'What it said before.',
      created_by: parts.member,
    };
  },
  'cases.earlier_closing': onCase((tenant, parts) => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    closed_on: '2026-11-20',
    reason: 'done',
    summary: 'A synthetic summary.',
    outcomes: '[]',
  })),
  'cases.copy_request': onCase((tenant, parts) => ({
    tenant_id: tenant.id,
    case_id: parts.caseId,
    due_on: '2026-12-31',
  })),
};

describe('cases cross-tenant denial', { timeout: 120_000 }, () => {
  // A client can be read only through a case of theirs, so theirs is added too.
  const withCase: RowInserter = (tenant, row) =>
    asMigratorIn(tenant.id, async (client) => {
      const { member, service } = await addCaseParts(client, tenant);
      const id = await insertRow(client, 'cases.client', row);
      await insertRow(client, 'cases.case', caseRow(tenant, { member, service, client: id }));
      return id;
    });

  it.each(Object.keys(FACTORIES))('%s', (table) =>
    expectCrossTenantDenial(
      table,
      FACTORIES[table] as RowFactory,
      table === 'cases.client' ? withCase : undefined,
    ),
  );
});

describe('cases foreign keys', { timeout: 60_000 }, () => {
  let a: TestTenant;
  let own: CaseParts;
  let other: CaseParts;
  let otherTeam: string;

  beforeAll(async () => {
    a = await createTestTenant();
    const b = await createTestTenant();
    own = await asMigratorIn(a.id, (client) => addCaseParts(client, a));
    [other, otherTeam] = await asMigratorIn(b.id, async (client) => {
      const parts = await addCaseParts(client, b);
      return [parts, await insertRow(client, 'app.team', teamRow(b, parts.member))];
    });
  });

  it("refuse another tenant's service, client, team, member and goal", async () => {
    const cases: [string, string, Row][] = [
      ['service', 'cases.case', caseRow(a, { ...own, service: other.service })],
      ['client', 'cases.case', caseRow(a, { ...own, client: other.client })],
      ['member', 'cases.client', clientRow(a, other.member)],
      [
        'intake team',
        'cases.service',
        serviceRow(a, own.member, { opens_to: 'people_on_it', intake_team_id: otherTeam }),
      ],
      [
        'team',
        'cases.case_access',
        childRow.access(a, own, { membership_id: null, team_id: otherTeam }),
      ],
      ['goal', 'cases.action', childRow.action(a, own, other.caseId)],
    ];
    for (const [what, table, row] of cases) {
      expect(await insertOutcome('app_api', a, table, row), `${table}: ${what}`).toBe('23503');
    }
    expect(await insertOutcome('app_api', a, 'cases.case', caseRow(a, own))).toBe('ok');
  });
});
