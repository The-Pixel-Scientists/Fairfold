// SPDX-License-Identifier: AGPL-3.0-or-later
//
// One approval waiting for the demo's grant manager (#244), so Approvals
// opens on something to decide rather than an empty list. The programme
// officer put forward the case for the Young Makers Fund, which working.ts
// writes, two days ago; the programme manager may approve it, as anyone who
// approves programme cases and did not ask may (#208).
//
// The rows are written as the API would leave them, with their own times,
// past the triggers that stamp now() and ask for an open session. The
// workflow is stored as grants ships it, which a test in apps/api checks
// against modules/grants.

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import type { PartWriter } from '../wave1/write.ts';
import { backdated, OFFICER } from './desk.ts';

const DAY = 86_400_000;

/** The approval of a programme's case, as modules/grants/src/contracts/award/workflows.ts ships it. */
export const shippedProgrammeCaseWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'grants.programme_case',
    version: 1,
    sensitiveRead: false,
    states: [
      { id: 'requested', label: 'Waiting for approval' },
      { id: 'approved', label: 'Approved', terminal: true },
    ],
    initial: 'requested',
    transitions: [
      {
        from: 'requested',
        to: 'approved',
        label: 'Approve the case',
        permission: 'grants.programmes.approve',
        approval: 'approve_programme_case',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_programme_case',
        label: 'Approve the case for a programme',
        approveLabel: 'Approve case',
        rejectLabel: 'Reject case',
        permission: 'grants.programmes.approve',
        approvers: 1,
        movesMoney: false,
      },
    ],
  }),
);

/** The programme whose case waits: a draft that opens its first round in a few weeks. */
const PROGRAMME = 'Young Makers Fund';

export async function writeApprovals(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId, written } = writer;
  const index = tenant.staff.findIndex(([g, f]) => g === OFFICER[0] && f === OFFICER[1]);
  const officer = written['app.membership']?.[index];
  if (index < 0 || officer === undefined)
    throw new Error(`${tenant.name} has no programme officer.`);
  const { rows } = await client.query<{ id: string }>(
    `SELECT c.id FROM grants.programme_case c
       JOIN grants.programme p ON p.id = c.programme_id
      WHERE p.title = $1`,
    [PROGRAMME],
  );
  const programmeCase = rows[0]?.id;
  if (programmeCase === undefined) throw new Error(`${tenant.name} has no case for ${PROGRAMME}.`);

  const asked = new Date(Date.now() - 2 * DAY);
  await backdated(
    client,
    [
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['grants.programme_case', 'set_updated_at'],
    ],
    async () => {
      const definitionId = await insert('app.workflow_definition', {
        tenant_id: tenantId,
        key: shippedProgrammeCaseWorkflow.key,
        created_by: officer,
        created_at: asked,
      });
      const versionId = await insert('app.workflow_definition_version', {
        tenant_id: tenantId,
        definition_id: definitionId,
        version: 1,
        document: JSON.stringify(shippedProgrammeCaseWorkflow),
        created_by: officer,
        created_at: asked,
      });
      const requestId = await insert('app.approval_request', {
        tenant_id: tenantId,
        definition_version_id: versionId,
        definition_key: shippedProgrammeCaseWorkflow.key,
        step_id: 'approve_programme_case',
        required_approvals: 1,
        requested_by: officer,
        requested_at: asked,
        updated_at: asked,
      });
      await client.query(
        `UPDATE grants.programme_case
            SET approval_request_id = $2, updated_by = $3, updated_at = $4
          WHERE id = $1`,
        [programmeCase, requestId, officer, asked],
      );
    },
  );
}
