// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Delegated authority on approval requests (#329, migration 0385), against
// the test database as app_api: the count and holders a request keeps from
// the organisation's rules, decisions by holders only (refused by the
// server, and again by the database with the server's check bypassed), a
// request refused when no rule covers the amount, a board's matter, amounts
// in another currency, and Governance's own rules through the API's adapter.

import { randomUUID } from 'node:crypto';

import type { AuthorityAnswer, CoveringRule } from '@pixel-scientists/domain/workflow';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { asMember, attempt } from '../../../../../packages/db/test/app/workflow-fixtures.ts';
import {
  asMigratorIn,
  createTestTenant,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import {
  addActor,
  APPROVER_ROLES,
  asActor,
  flow,
  kindOf,
  Links,
  REQUESTER_ROLES,
  storeDefinition,
  type Actor,
} from '../../../test/approvals-support.ts';
import { switchModule } from '../../../test/modules-on.ts';
import { delegatedAuthority } from '../../modules.ts';
import { ApiError } from '../../problems.ts';
import { createWorkflowService, type DelegatedAuthority } from './service.ts';

const links = new Links();
const signOff = flow('grants.sign_off', 'grants.data.export');

/** What Governance answers next, and what the platform asked it. */
let answer: AuthorityAnswer = { source: 'default' };
const asked: { action: string; amountMinor: number }[] = [];
const boards = new Map<string, string>();
const stand: DelegatedAuthority = {
  answer: (_tx, action, amountMinor) => {
    asked.push({ action, amountMinor });
    return Promise.resolve(answer);
  },
  boardNames: (_tx, ids) =>
    Promise.resolve(
      new Map(ids.flatMap((id) => (boards.has(id) ? [[id, boards.get(id) ?? '']] : []))),
    ),
};
const service = createWorkflowService(
  [{ ...kindOf(signOff, links), governs: 'payment' }],
  () => Promise.resolve(),
  stand,
);

let tenant: TestTenant;
let requester: Actor;
let byRole: Actor;
let byTeam: Actor;
let outsider: Actor;
let team: string;

const rows = <T>(query: string, values: unknown[] = []): Promise<T[]> =>
  asMigratorIn(tenant.id, async (client) => (await client.query(query, values)).rows as T[]);

async function refusedAs(work: Promise<unknown>): Promise<{ status: number; reason?: string }> {
  try {
    await work;
  } catch (error) {
    if (error instanceof ApiError) return { status: error.status, reason: error.reason };
    throw error;
  }
  throw new Error('The work was not refused.');
}

/** A governed request for `amountMinor`, by the requester, linked to a subject. */
async function ask(amountMinor = 50_000, currency?: string): Promise<string> {
  const id = await asActor(service, requester, (workflow) =>
    workflow.request({
      definitionKey: 'grants.sign_off',
      stepId: 'sign_off',
      governed: {
        action: 'payment',
        amountMinor,
        ...(currency === undefined ? {} : { currency }),
      },
    }),
  );
  links.link(id);
  return id;
}

const rule = (values: Partial<CoveringRule> & Pick<CoveringRule, 'holderKind' | 'holder'>) => ({
  id: randomUUID(),
  approvers: 1,
  ceilingMinor: null,
  ...values,
});

beforeAll(async () => {
  tenant = await createTestTenant();
  [requester, byRole, byTeam, outsider] = await Promise.all([
    addActor(tenant, REQUESTER_ROLES),
    addActor(tenant, [...APPROVER_ROLES, 'analyst']),
    addActor(tenant),
    addActor(tenant),
  ]);
  await switchModule(tenant, 'grants');
  await switchModule(tenant, 'governance');
  team = await asMigratorIn(tenant.id, async (client) => {
    const id = await insertRow(client, 'app.team', {
      tenant_id: tenant.id,
      name: 'Finance team',
      created_by: byRole.id,
      updated_by: byRole.id,
    });
    await insertRow(client, 'app.team_member', {
      tenant_id: tenant.id,
      team_id: id,
      membership_id: byTeam.id,
      created_by: byRole.id,
      updated_by: byRole.id,
    });
    return id;
  });
  await storeDefinition(tenant, byRole, signOff);
}, 60_000);

beforeEach(() => {
  answer = { source: 'default' };
  asked.length = 0;
});

describe('a request under delegated authority', () => {
  it('works as before where the organisation has no rule for the action', async () => {
    const id = await ask();

    const [row] = await rows<{ authority: unknown; required_approvals: number }>(
      'SELECT authority, required_approvals FROM app.approval_request WHERE id = $1',
      [id],
    );
    expect(row).toEqual({ authority: null, required_approvals: 1 });
    expect(asked).toEqual([{ action: 'payment', amountMinor: 50_000 }]);
    const detail = await asActor(service, outsider, (workflow) =>
      workflow.decide(id, { outcome: 'approve' }),
    );
    expect(detail).toMatchObject({ status: 'approved', authority: null });
  });

  it('is on the settings page, as what decides instead of the number there (#1154)', async () => {
    const step = async () =>
      (await asActor(service, requester, (workflow) => workflow.settings())).workflows[0]?.steps[0];
    expect(await step()).not.toHaveProperty('authority');

    answer = {
      source: 'rules',
      rules: [rule({ holderKind: 'team', holder: team, approvers: 2, ceilingMinor: 1_000_000 })],
    };
    expect(await step()).toMatchObject({
      approvers: 1,
      authority: { currency: 'GBP', bands: [{ upToMinor: 1_000_000, approvers: 2 }] },
    });

    await switchModule(tenant, 'governance', false);
    expect(await step()).not.toHaveProperty('authority');
    await switchModule(tenant, 'governance');
  });

  it('takes its count from the narrowest rule and lets only the holders decide', async () => {
    const narrow = rule({
      holderKind: 'role',
      holder: 'analyst',
      approvers: 2,
      ceilingMinor: 100_000,
    });
    const wide = rule({ holderKind: 'team', holder: team, approvers: 1 });
    const needsMore = rule({ holderKind: 'role', holder: 'reviewer', approvers: 3 });
    answer = { source: 'rules', rules: [wide, needsMore, narrow] };

    const id = await ask();

    const [row] = await rows<{ authority: unknown; required_approvals: number }>(
      'SELECT authority, required_approvals FROM app.approval_request WHERE id = $1',
      [id],
    );
    expect(row?.required_approvals).toBe(2);
    expect(row?.authority).toEqual({
      rules: [narrow.id, wide.id].sort(),
      approvers: 2,
      roles: ['analyst'],
      teams: [team],
      boards: [],
    });

    const seen = await asActor(service, outsider, (workflow) => workflow.state(id));
    expect(seen).toMatchObject({
      canDecide: false,
      authority: { approvers: 2, roles: ['Analyst'], teams: ['Finance team'], boards: [] },
    });
    const inbox = await asActor(service, outsider, (workflow) => workflow.list('to_decide'));
    expect(inbox.requests.map((request) => request.id)).not.toContain(id);
    expect(
      await refusedAs(
        asActor(service, outsider, (workflow) => workflow.decide(id, { outcome: 'approve' })),
      ),
    ).toEqual({ status: 403, reason: 'not_holder' });

    const first = await asActor(service, byRole, (workflow) =>
      workflow.decide(id, { outcome: 'approve' }),
    );
    expect(first).toMatchObject({ status: 'pending', approvals: 1, requiredApprovals: 2 });
    const second = await asActor(service, byTeam, (workflow) =>
      workflow.decide(id, { outcome: 'approve' }),
    );
    expect(second).toMatchObject({ status: 'approved', approvals: 2 });
  });

  it('may be held by a role the organisation made, and says who may decide each (#1186, #1187)', async () => {
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.tenant_role', {
        tenant_id: tenant.id,
        key: 'custom_signatory',
        name: 'Signatory',
        description: '',
        permissions: ['grants.data.export'],
        created_by: byRole.id,
        updated_by: byRole.id,
      }),
    );
    const signatory = await addActor(tenant, [...APPROVER_ROLES, 'custom_signatory']);
    answer = {
      source: 'rules',
      rules: [
        rule({ holderKind: 'role', holder: 'custom_signatory' }),
        rule({ holderKind: 'role', holder: 'custom_removed' }),
      ],
    };
    const id = await ask();
    const standing = (actor: Actor) =>
      asActor(service, actor, async (workflow) => (await workflow.standing([id])).get(id));
    expect(await standing(signatory)).toBe('may_decide');
    expect(await standing(outsider)).toBe('not_holder');
    expect(await standing(requester)).not.toBe('may_decide');
    expect(
      await asActor(service, requester, (workflow) =>
        workflow.holdersAmong(id, [outsider.id, signatory.id]),
      ),
    ).toEqual([signatory.id]);

    const decided = await asActor(service, signatory, (workflow) =>
      workflow.decide(id, { outcome: 'approve' }),
    );
    expect(decided).toMatchObject({
      status: 'approved',
      authority: {
        roles: expect.arrayContaining(['Signatory', 'A role no longer on record']) as string[],
      },
    });
    expect(await standing(signatory)).toBeUndefined();
  });

  it('is held to its authority by the database, whatever the server does', async () => {
    answer = { source: 'rules', rules: [rule({ holderKind: 'team', holder: team })] };
    const id = await ask();
    const insert = `INSERT INTO app.approval_decision (tenant_id, request_id, decided_by, outcome)
                    VALUES ($1, $2, $3, 'approve')`;

    const results = await Promise.all([
      asMember(tenant.id, outsider, (client) =>
        attempt(client, insert, [tenant.id, id, outsider.id]),
      ),
      asMember(tenant.id, byRole, (client) => attempt(client, insert, [tenant.id, id, byRole.id])),
      asMember(tenant.id, byTeam, (client) => attempt(client, insert, [tenant.id, id, byTeam.id])),
    ]);

    expect(results).toEqual([
      '23514 approval_decision_authority',
      '23514 approval_decision_authority',
      'ok',
    ]);
  });

  it('refuses an authority the database cannot read', async () => {
    const version = (
      await rows<{ id: string }>(
        'SELECT id FROM app.workflow_definition_version ORDER BY version DESC LIMIT 1',
      )
    )[0]?.id;
    const insert = `INSERT INTO app.approval_request
                      (tenant_id, definition_version_id, step_id, requested_by, authority)
                    VALUES ($1, $2, 'sign_off', $3, $4)`;
    const shaped = (authority: unknown) =>
      asMember(tenant.id, requester, (client) =>
        attempt(client, insert, [tenant.id, version, requester.id, JSON.stringify(authority)]),
      );
    const good = { rules: [randomUUID()], approvers: 2, roles: ['analyst'], teams: [], boards: [] };

    expect(await shaped(good)).toBe('ok');
    expect(await shaped({ ...good, approvers: 10 })).toBe('23514 approval_request_authority');
    expect(await shaped({ ...good, roles: [] })).toBe('23514 approval_request_authority');
    expect(await shaped({ ...good, roles: ['Not A Code'] })).toBe(
      '23514 approval_request_authority',
    );
    expect(await shaped({ ...good, teams: ['not-an-id'] })).toBe(
      '23514 approval_request_authority',
    );
    expect(await shaped({ ...good, approvers: null })).toBe('23514 approval_request_authority');
    expect(
      await shaped({ rules: [], approvers: 1, roles: ['analyst'], teams: [], boards: [] }),
    ).toBe('23514 approval_request_authority');
    expect(await shaped({ ...good, extra: true })).toBe('23514 approval_request_authority');
  });

  it('is refused, with nothing written, when rules exist and none covers the amount', async () => {
    answer = { source: 'rules', rules: [] };
    const before = await rows<{ n: string }>('SELECT count(*) AS n FROM app.approval_request');

    expect(await refusedAs(ask())).toEqual({ status: 409, reason: 'no_authority' });
    expect(await rows<{ n: string }>('SELECT count(*) AS n FROM app.approval_request')).toEqual(
      before,
    );
  });

  it('leaves a board’s matter to the step’s own count and names the board', async () => {
    const board = randomUUID();
    boards.set(board, 'Board of trustees');
    answer = {
      source: 'rules',
      rules: [rule({ holderKind: 'board', holder: board, approvers: 3 })],
    };

    const id = await ask();

    const [row] = await rows<{ required_approvals: number }>(
      'SELECT required_approvals FROM app.approval_request WHERE id = $1',
      [id],
    );
    expect(row?.required_approvals).toBe(1);
    const detail = await asActor(service, outsider, (workflow) =>
      workflow.decide(id, { outcome: 'approve' }),
    );
    expect(detail).toMatchObject({
      status: 'approved',
      authority: { approvers: null, roles: [], teams: [], boards: ['Board of trustees'] },
    });
  });

  it('asks about an amount in another currency in the base currency, at today’s rate', async () => {
    expect(await refusedAs(ask(10_000, 'EUR'))).toEqual({ status: 409, reason: 'no_rate' });
    await asMigratorIn(tenant.id, (client) =>
      insertRow(client, 'app.exchange_rate', {
        tenant_id: tenant.id,
        currency: 'EUR',
        base_currency: 'GBP',
        rate: '0.85',
        effective_on: '2020-01-01',
        created_by: byRole.id,
      }),
    );

    await ask(10_000, 'EUR');

    expect(asked.at(-1)).toEqual({ action: 'payment', amountMinor: 8_500 });
  });

  it('asks nothing while Governance is off', async () => {
    answer = { source: 'rules', rules: [] };
    await switchModule(tenant, 'governance', false);
    try {
      const id = await ask();
      const [row] = await rows<{ authority: unknown }>(
        'SELECT authority FROM app.approval_request WHERE id = $1',
        [id],
      );
      expect(row?.authority).toBeNull();
      expect(asked).toEqual([]);
    } finally {
      await switchModule(tenant, 'governance');
    }
  });
});

describe("the API's adapter to Governance", () => {
  it('answers from the rules in force that cover the amount', async () => {
    const write = (values: Record<string, unknown>) =>
      asMigratorIn(tenant.id, (client) =>
        insertRow(client, 'governance.delegation_rule', {
          tenant_id: tenant.id,
          duty: 'Approve payments',
          action: 'payment_details',
          created_by: byRole.id,
          updated_by: byRole.id,
          ...values,
        }),
      );
    const small = await write({
      ceiling_minor: 1_000_000,
      approvers: 1,
      holder_kind: 'team',
      holder_team_id: team,
    });
    await write({
      ceiling_minor: null,
      approvers: 2,
      holder_kind: 'role',
      holder_role: 'analyst',
      ends_on: '2020-01-31',
    });

    const read = (amountMinor: number) =>
      asActor(service, requester, (_workflow, tx) =>
        delegatedAuthority.answer(tx, 'payment_details', amountMinor),
      );

    expect(await read(500_000)).toEqual({
      source: 'rules',
      rules: [
        { id: small, approvers: 1, ceilingMinor: 1_000_000, holderKind: 'team', holder: team },
      ],
    });
    expect(await read(5_000_000)).toEqual({ source: 'rules', rules: [] });
    expect(
      await asActor(service, requester, (_workflow, tx) =>
        delegatedAuthority.answer(tx, 'award', 1),
      ),
    ).toEqual({ source: 'default' });
  });
});
