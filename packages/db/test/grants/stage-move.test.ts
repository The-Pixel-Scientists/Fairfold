// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Migration 0321: a round's flow, and the moves between stages that wait for
// sign-off. Each tenant sees only its own moves; one waits at a time for an
// application; a settled move never changes, and the database says when it
// settled; app_api deletes none.

import type pg from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';

import { addSessionMember, committedAs } from '../app/workflow-fixtures.ts';
import { expectCrossTenantDenial } from '../cross-tenant.ts';
import {
  asMigratorIn,
  asRoleIn,
  createTestTenant,
  insertRow,
  insertStatement,
  outcome,
  type TestTenant,
} from '../tenants.ts';
import { addApplication, submit, type Parts } from './application-fixtures.ts';

const MOVE = { key: 'grants.stage_move', step: 'approve_move' } as const;

/** The stage-move workflow with one sign-off step, as the server stores the shipped one. */
async function storeWorkflow(client: pg.ClientBase, tenant: TestTenant, member: string) {
  const permission = 'grants.stage_moves.approve';
  const definition = await insertRow(client, 'app.workflow_definition', {
    tenant_id: tenant.id,
    key: MOVE.key,
    created_by: member,
  });
  return insertRow(client, 'app.workflow_definition_version', {
    tenant_id: tenant.id,
    definition_id: definition,
    version: 1,
    document: {
      key: MOVE.key,
      version: 1,
      sensitiveRead: false,
      states: [
        { id: 'waiting', label: 'Waiting for sign-off' },
        { id: 'approved', label: 'Signed off', terminal: true },
      ],
      initial: 'waiting',
      transitions: [
        { from: 'waiting', to: 'approved', label: 'Sign off', permission, approval: MOVE.step },
      ],
      approvalSteps: [
        {
          id: MOVE.step,
          label: 'Sign off the move',
          approveLabel: 'Sign off',
          rejectLabel: 'Turn down',
          permission,
          approvers: 1,
          movesMoney: false,
        },
      ],
    },
    created_by: member,
  });
}

/** A request for a move's sign-off in `tenant`, made and committed by a member with a live session. */
async function aMoveRequest(tenant: TestTenant): Promise<string> {
  const staff = await asMigratorIn(tenant.id, (client) => addSessionMember(client, tenant));
  return committedAs(tenant.id, staff, async (client) => {
    const stored = await client.query<{ id: string }>(
      `SELECT v.id FROM app.workflow_definition d
         JOIN app.workflow_definition_version v ON v.definition_id = d.id
        WHERE d.key = $1`,
      [MOVE.key],
    );
    const version = stored.rows[0]?.id ?? (await storeWorkflow(client, tenant, staff.id));
    return insertRow(client, 'app.approval_request', {
      tenant_id: tenant.id,
      definition_version_id: version,
      step_id: MOVE.step,
      requested_by: staff.id,
    });
  });
}

const moveRow = (owner: TestTenant, id: string, of: Parts, request: string) => ({
  tenant_id: owner.id,
  application_id: id,
  round_id: of.round,
  from_stage_id: of.stages[0],
  to_stage_id: of.stages[1],
  path_id: 'path_1',
  approval_request_id: request,
  created_by: of.member,
});

let tenant: TestTenant;
let application: string;
let parts: Parts;
let move: string;
beforeAll(async () => {
  tenant = await createTestTenant();
  ({ id: application, parts } = await asMigratorIn(tenant.id, async (client) => {
    const made = await addApplication(client, tenant);
    await submit(client, made.id, made.parts.stages[0]);
    return made;
  }));
  const request = await aMoveRequest(tenant);
  move = await asMigratorIn(tenant.id, (client) =>
    insertRow(client, 'grants.stage_move', moveRow(tenant, application, parts, request)),
  );
}, 60_000);

describe('grants.stage_move', { timeout: 60_000 }, () => {
  it("keeps each tenant's moves from every other tenant", async () => {
    await expectCrossTenantDenial('grants.stage_move', async (client, owner) => {
      const made = await addApplication(client, owner);
      return moveRow(owner, made.id, made.parts, await aMoveRequest(owner));
    });
  });

  it('lets one move wait at a time for an application, and only between two stages', async () => {
    const request = await aMoveRequest(tenant);
    await asRoleIn('app_api', tenant.id, async (client) => {
      const again = insertStatement(
        client,
        'grants.stage_move',
        moveRow(tenant, application, parts, request),
      );
      expect(await outcome(client, again.text, again.values)).toBe('23505');
      const nowhere = insertStatement(client, 'grants.stage_move', {
        ...moveRow(tenant, application, parts, request),
        to_stage_id: parts.stages[0],
      });
      expect(await outcome(client, nowhere.text, nowhere.values)).toBe('23514');
    });
  });

  it('settles a move once, when the database says, and never deletes one', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      expect(
        await outcome(client, 'UPDATE grants.stage_move SET path_id = $2 WHERE id = $1', [
          move,
          'path_2',
        ]),
      ).toBe('42501');
      await client.query(
        "UPDATE grants.stage_move SET status = 'withdrawn', settled_by = $2 WHERE id = $1",
        [move, parts.member],
      );
      const { rows } = await client.query<{ settled_at: Date | null }>(
        'SELECT settled_at FROM grants.stage_move WHERE id = $1',
        [move],
      );
      expect(rows[0]?.settled_at).toBeInstanceOf(Date);
      expect(
        await outcome(client, "UPDATE grants.stage_move SET status = 'moved' WHERE id = $1", [
          move,
        ]),
      ).toBe('23514');
      expect(await outcome(client, 'DELETE FROM grants.stage_move WHERE id = $1', [move])).toBe(
        '42501',
      );
    });
  });
});

describe('grants.round.flow', () => {
  it('holds an object or nothing, and app_api may change it', async () => {
    await asRoleIn('app_api', tenant.id, async (client) => {
      const set = 'UPDATE grants.round SET flow = $2 WHERE id = $1';
      expect(await outcome(client, set, [parts.round, JSON.stringify({ open: true })])).toBe('ok');
      expect(await outcome(client, set, [parts.round, null])).toBe('ok');
      expect(await outcome(client, set, [parts.round, JSON.stringify([1, 2])])).toBe('23514');
    });
  });
});
