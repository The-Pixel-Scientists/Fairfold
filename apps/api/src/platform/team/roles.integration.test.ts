// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's own roles (issue 90) through the whole API against the test
// database: an administrator makes a role from chosen permissions, gives it
// to a member, and the policy honours it on another route at once. Changing
// a shipped role, removing a role somebody holds, and the audit events.

import { randomUUID } from 'node:crypto';

import { roles as shipped } from '@pixel-scientists/domain/platform';
import type { TeamRole, TeamRolesAnswer } from '@pixel-scientists/domain/platform/team';
import type { ApprovalSettings } from '@pixel-scientists/domain/workflow';
import { variationWorkflow } from '@pixel-scientists/grants/contracts';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { connectionSettings } from '../../../../../packages/db/test/connect.ts';
import {
  asMigratorIn,
  createTestTenant,
  createTestUser,
  insertRow,
  type TestTenant,
} from '../../../../../packages/db/test/tenants.ts';
import { testAuth, testSession } from '../../../test/support.ts';
import { buildApp } from '../../app.ts';
import { Secret } from '../../config.ts';
import { openDatabase, type ApiDatabase } from '../../database.ts';
import { createLogger } from '../../logger.ts';
import { composeModules } from '../../modules.ts';
import { approvalKinds } from '../approvals/kinds.ts';
import { createWorkflowService } from '../approvals/service.ts';

interface Person {
  readonly userId: string;
  readonly membershipId: string;
}

let api: FastifyInstance;
let database: ApiDatabase;
const stand = testAuth();
let tenant: TestTenant;
let other: TestTenant;
let admin: Person;

async function add(target: TestTenant, roles: string[]): Promise<Person> {
  const userId = await createTestUser();
  const membershipId = await asMigratorIn(target.id, (client) =>
    insertRow(client, 'app.membership', {
      tenant_id: target.id,
      user_id: userId,
      roles,
      status: 'active',
    }),
  );
  return { userId, membershipId };
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

function call(
  who: Person,
  method: Method,
  url: string,
  payload?: object,
  target = tenant,
  openedAt?: string,
): Promise<LightMyRequestResponse> {
  return api.inject({
    method,
    url: `/api${url}`,
    headers: {
      ...stand.as({
        app: 'console',
        session: testSession({
          app: 'console',
          userId: who.userId,
          tenant: target.id,
          recentAuthAt: new Date(Date.now() - 60_000),
        }),
      }),
      'idempotency-key': randomUUID(),
      ...(openedAt === undefined ? {} : { 'opened-at': openedAt }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

const actions = (target: TestTenant, entityId: string) =>
  asMigratorIn(target.id, async (client) =>
    (
      await client.query<{ action: string }>(
        'SELECT action FROM app.audit_event WHERE entity_id = $1 ORDER BY occurred_at, id',
        [entityId],
      )
    ).rows.map(({ action }) => action),
  );

const lastChanges = (target: TestTenant, entityId: string) =>
  asMigratorIn(
    target.id,
    async (client) =>
      (
        await client.query<{ changes: object }>(
          `SELECT changes FROM app.audit_event WHERE entity_id = $1
          ORDER BY occurred_at DESC, id DESC LIMIT 1`,
          [entityId],
        )
      ).rows.map(({ changes }) => changes)[0],
  );

beforeAll(async () => {
  const appApi = connectionSettings('app_api');
  const logger = createLogger({ level: 'silent' });
  database = openDatabase(
    {
      host: appApi.host,
      port: appApi.port,
      database: appApi.database,
      password: new Secret(appApi.password),
    },
    logger,
  );
  api = await buildApp({
    logger,
    checkDatabase: () => Promise.resolve(),
    inTenant: database.inTenant,
    auth: stand.module,
    workflow: createWorkflowService(approvalKinds, () => Promise.resolve()),
    ...composeModules({
      publicTenants: database.publicTenants,
      // Sessions are stand-ins here, so there are none to revoke and no invitations to send.
      auth: {
        revokeSessionsForMembership: () => Promise.resolve(0),
        createInvitation: () => Promise.reject(new Error('Not used here.')),
      },
    }),
  });
  [tenant, other] = await Promise.all([createTestTenant(), createTestTenant()]);
  admin = await add(tenant, ['tenant_admin']);
  await asMigratorIn(tenant.id, (client) =>
    client.query(
      `INSERT INTO app.tenant_module (tenant_id, module, enabled, updated_by)
       VALUES ($1, 'grants', true, $2)`,
      [tenant.id, admin.membershipId],
    ),
  );
}, 60_000);

afterAll(async () => {
  await api.close();
  await database.close();
});

describe("a funder's own roles", { timeout: 60_000 }, () => {
  it('makes a role, gives it to a member, and the policy honours it at once', async () => {
    const made = await call(admin, 'POST', '/console/team/roles', {
      name: 'Finance officer',
      description: 'Reads applications to check budgets.',
      permissions: ['grants.applications.read'],
    });
    expect(made.statusCode).toBe(201);
    const role = made.json<TeamRole>();
    expect(role).toMatchObject({
      key: 'custom_finance_officer',
      kind: 'own',
      name: 'Finance officer',
      holders: 0,
    });

    const member = await add(tenant, ['analyst']);
    expect(
      (
        await call(admin, 'PUT', `/console/team/members/${member.membershipId}/roles`, {
          roles: [role.key],
        })
      ).statusCode,
    ).toBe(200);

    expect((await call(member, 'GET', '/console/submissions')).statusCode).toBe(200);
    expect((await call(member, 'GET', '/console/team')).statusCode).toBe(403);

    const changed = await call(admin, 'PUT', `/console/team/roles/${role.id ?? ''}`, {
      name: 'Finance officer',
      permissions: ['grants.reviews.score'],
    });
    expect(changed.statusCode).toBe(200);
    expect((await call(member, 'GET', '/console/submissions')).statusCode).toBe(403);

    expect(await actions(tenant, role.id ?? '')).toEqual([
      'platform.role.created',
      'platform.role.changed',
    ]);

    // Only what changed is recorded, the description included (#1157).
    await call(admin, 'PUT', `/console/team/roles/${role.id ?? ''}`, {
      name: 'Finance officer',
      description: 'Scores budgets.',
      permissions: ['grants.reviews.score'],
    });
    expect(await lastChanges(tenant, role.id ?? '')).toEqual({
      'app.tenant_role.description': { before: '', after: 'Scores budgets.' },
    });
  });

  it('counts nobody as able to approve whose role cannot decide requests (#1190)', async () => {
    const holders = async () =>
      (await call(admin, 'GET', '/console/settings/approvals'))
        .json<ApprovalSettings>()
        .workflows.flatMap(({ steps }) => steps)
        .find(({ id }) => id === variationWorkflow.approvalSteps[0].id)?.holders;
    const save = async (permissions: string[], role?: TeamRole) => {
      const answered = await call(
        admin,
        role === undefined ? 'POST' : 'PUT',
        `/console/team/roles${role === undefined ? '' : `/${role.id ?? ''}`}`,
        { name: 'Variations signatory', permissions },
      );
      expect(answered.statusCode, answered.body).toBeLessThan(300);
      return answered.json<TeamRole>();
    };
    const role = await save(['grants.variations.approve']);
    await add(tenant, [role.key]);
    expect(await holders()).toBe(0);

    await save(['grants.variations.approve', 'platform.approvals.decide'], role);
    expect(await holders()).toBe(1);
  });

  it('refuses a change made from an older copy, of a shipped role nobody had changed too (#1123)', async () => {
    const made = await call(admin, 'POST', '/console/team/roles', {
      name: 'Payments clerk',
      permissions: ['grants.applications.read', 'grants.payments.request'],
    });
    const role = made.json<TeamRole>();
    const listed = async (key: string) =>
      (await call(admin, 'GET', '/console/team/roles'))
        .json<{ roles: TeamRole[] }>()
        .roles.find((each) => each.key === key);
    const shipped = await listed('analyst');
    const cases = [
      {
        key: role.key,
        opened: role.updatedAt,
        path: `/console/team/roles/${role.id ?? ''}`,
        body: { name: 'Payments clerk' },
      },
      {
        key: 'analyst',
        opened: shipped?.updatedAt,
        path: '/console/team/roles',
        body: { key: 'analyst' },
      },
    ];
    for (const { key, opened, path, body } of cases) {
      const save = (permissions: string[]) =>
        call(admin, 'PUT', path, { ...body, permissions }, tenant, opened);
      const taken = await save(['grants.applications.read']);
      expect(taken.statusCode, taken.body).toBe(200);
      const stale = await save(['grants.applications.read', 'grants.payments.request']);
      expect(stale.statusCode).toBe(409);
      expect(stale.json<{ type: string }>().type).toBe('/problems/record-changed');
      expect((await listed(key))?.permissions).toEqual(['grants.applications.read']);
    }
    await call(admin, 'DELETE', `/console/team/roles/${(await listed('analyst'))?.id ?? ''}`);
  });

  it('refuses to remove a role somebody holds, and removes it once nobody does', async () => {
    const role = (
      await call(admin, 'POST', '/console/team/roles', {
        name: 'Panel chair',
        permissions: ['grants.reviews.score'],
      })
    ).json<TeamRole>();
    const member = await add(tenant, [role.key]);

    const refused = await call(admin, 'DELETE', `/console/team/roles/${role.id ?? ''}`);
    expect(refused.statusCode).toBe(409);

    await call(admin, 'PUT', `/console/team/members/${member.membershipId}/roles`, {
      roles: ['reviewer'],
    });
    expect((await call(admin, 'DELETE', `/console/team/roles/${role.id ?? ''}`)).statusCode).toBe(
      204,
    );
    const listed = (await call(admin, 'GET', '/console/team/roles')).json<TeamRolesAnswer>();
    expect(listed.roles.map(({ key }) => key)).not.toContain(role.key);
  });

  it('refuses a name another role has, and a role key that is not made', async () => {
    const taken = await call(admin, 'POST', '/console/team/roles', {
      name: 'finance officer',
      permissions: ['grants.reviews.score'],
    });
    expect(taken.statusCode).toBe(400);

    const member = await add(tenant, ['reviewer']);
    const unknown = await call(admin, 'PUT', `/console/team/members/${member.membershipId}/roles`, {
      roles: ['custom_nothing_here'],
    });
    expect(unknown.statusCode).toBe(400);
  });

  it('refuses a name that only looks different, by the funder’s own words too (#1194)', async () => {
    const make = (name: string) =>
      call(admin, 'POST', '/console/team/roles', { name, permissions: ['grants.reviews.score'] });
    const wordings = (text: string) =>
      call(admin, 'PUT', '/console/settings/wording', {
        words: [{ key: 'role.reviewer', text }],
        defaultStages: [],
      });
    expect((await make('Case  worker')).statusCode).toBe(400);

    const own = await make('Judge');
    expect(own.statusCode, own.body).toBe(201);
    // The other way round: a word for a shipped role that an own role already goes by.
    const clash = await wordings(' judge ');
    expect(clash.statusCode).toBe(400);
    expect(clash.json<{ errors: { field: string }[] }>().errors[0]?.field).toBe(
      'body.words.0.text',
    );

    expect((await wordings('Assessor')).statusCode).toBe(200);
    expect((await make('assessor')).statusCode).toBe(400);
    expect((await make('Reviewer')).statusCode).toBe(400);
  });

  it('still changes a role made before its name clashed (#1194)', async () => {
    const made = await call(admin, 'POST', '/console/team/roles', {
      name: 'Triage',
      permissions: ['grants.applications.read'],
    });
    const { id } = made.json<TeamRole>();
    await asMigratorIn(tenant.id, (client) =>
      client.query(
        `UPDATE app.tenant SET wording = wording || '{"role.analyst": "Triage"}' WHERE id = $1`,
        [tenant.id],
      ),
    );
    const save = (name: string) =>
      call(admin, 'PUT', `/console/team/roles/${id ?? ''}`, {
        name,
        permissions: ['grants.reviews.score'],
      });
    expect((await save('Triage')).statusCode).toBe(200);
    expect((await save('TRIAGE')).statusCode).toBe(400);
  });

  it('changes a shipped role and puts it back, and never the administrator', async () => {
    const changed = await call(admin, 'PUT', '/console/team/roles', {
      key: 'reviewer',
      permissions: ['grants.reviews.score'],
    });
    expect(changed.statusCode).toBe(200);
    const role = changed.json<TeamRole>();
    expect(role).toMatchObject({ kind: 'changed', permissions: ['grants.reviews.score'] });

    const reviewer = await add(tenant, ['reviewer']);
    const session = (await call(reviewer, 'GET', '/console/team/roles')).statusCode;
    expect(session).toBe(403);

    expect((await call(admin, 'DELETE', `/console/team/roles/${role.id ?? ''}`)).statusCode).toBe(
      204,
    );
    const listed = (await call(admin, 'GET', '/console/team/roles')).json<TeamRolesAnswer>();
    expect(listed.roles.find(({ key }) => key === 'reviewer')?.kind).toBe('shipped');
    // Putting it back is a change to it, not its removal (#1157).
    expect(await actions(tenant, role.id ?? '')).toEqual([
      'platform.role.changed',
      'platform.role.changed',
    ]);
    expect(await lastChanges(tenant, role.id ?? '')).toMatchObject({
      'app.tenant_role.key': { after: 'reviewer' },
      'app.tenant_role.permissions': {
        before: ['grants.reviews.score'],
        after: [...shipped.reviewer.permissions],
      },
    });

    const admins = await call(admin, 'PUT', '/console/team/roles', {
      key: 'tenant_admin',
      permissions: ['grants.reviews.score'],
    });
    expect(admins.statusCode).toBe(400);
  });

  it("keeps one funder's roles from another", async () => {
    const otherAdmin = await add(other, ['tenant_admin']);
    const listed = (
      await call(otherAdmin, 'GET', '/console/team/roles', undefined, other)
    ).json<TeamRolesAnswer>();
    expect(listed.roles.filter(({ kind }) => kind === 'own')).toEqual([]);
  });
});
