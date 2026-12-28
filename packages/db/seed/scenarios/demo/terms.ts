// SPDX-License-Identifier: AGPL-3.0-or-later
//
// When the demo funder's grants start and end, and what was first agreed on
// them (ADR 0098), written after their schedules, reports and agreements. Hollinsea
// Men's Shed shows the whole story: it was given more money and then longer to
// finish, each asked for by the officer and approved by the programme
// manager, and had its last report moved to match. The
// others are as first agreed, and Brantmoor Women's Network says what nobody
// recorded, to be entered by hand. Every date is counted from the day the
// seed runs.
//
// The rows are written as the API would leave them, with their own times,
// past the triggers that stamp now(). The workflow is stored as grants ships
// it, which a test in apps/api checks against modules/grants.

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import type { PartWriter } from '../wave1/write.ts';
import { backdated, OFFICER, staffMember } from './desk.ts';

const DAY = 86_400_000;
const daysFromNow = (days: number) => new Date(Date.now() + days * DAY);
const dateFromNow = (days: number) => daysFromNow(days).toISOString().slice(0, 10);

/** The approval of a variation, as modules/grants/src/contracts/award/workflows.ts ships it. */
export const shippedVariationWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'grants.variation',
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
        label: 'Approve variation',
        permission: 'grants.variations.approve',
        approval: 'approve_variation',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_variation',
        label: 'Approve a variation of an award',
        approveLabel: 'Approve variation',
        rejectLabel: 'Reject variation',
        permission: 'grants.variations.approve',
        approvers: 1,
        movesMoney: true,
      },
    ],
  }),
);

interface TermsPlan {
  /** Days from seeding: agreed start and end, and the day the work did start and end. */
  readonly starts: number;
  readonly ends: number;
  readonly started?: number;
  readonly ended?: number;
  /** Whether the first terms are kept; a grant from before they were has none. */
  readonly kept: boolean;
}

/** By group. The varied grant's agreed dates are those after its variation. */
const plans: Readonly<Record<string, TermsPlan>> = {
  'Hollinsea Men’s Shed': { starts: -219, ends: -4, started: -212, ended: -4, kept: true },
  'Low Fellgate Young Carers': { starts: -219, ends: 32, started: -214, kept: true },
  'Brantmoor Women’s Network': { starts: -219, ends: 126, started: -210, kept: false },
  'Coldwell Staithes Mission Hall Trust': { starts: -219, ends: 136, started: -205, kept: true },
  'Brantmoor Digital Den': { starts: -24, ends: 195, started: -20, kept: true },
  'Stichting Vrienden van Hollinsea': { starts: 10, ends: 126, kept: true },
  'Staithes Tidal Energy Club': { starts: -45, ends: 56, started: -40, kept: true },
};

const VARIED = {
  group: 'Hollinsea Men’s Shed',
  money: {
    asked: -76,
    approved: -74,
    moreMinor: 60_000,
    reason:
      'The Saturday sessions are full by ten. This pays for tools and tea for a second one, on Wednesday evenings.',
  },
  dates: {
    asked: -72,
    approved: -70,
    firstEnd: -64,
    reason:
      'The yard was shut for eight weeks while the roof was mended, so the last sessions ran two months late.',
  },
  report: {
    title: 'End of grant report',
    first: -50,
    moved: -69,
    reason: 'Moved to a fortnight after the new end of the grant.',
  },
} as const;

interface Grant {
  id: string;
  name: string;
  award_minor: string;
  accepted_at: Date | null;
}

interface Instalment {
  id: string;
  due_on: string;
  amount_minor: string;
  basis: string;
  condition: string;
  paid_on: string | null;
}

export async function writeTerms(writer: PartWriter): Promise<void> {
  const { client, insert, tenant, tenantId } = writer;
  const manager = writer.member('programme_manager');
  const officer = staffMember(writer, OFFICER);
  const { rows: grants } = await client.query<Grant>(
    `SELECT a.id, o.name, d.amount_minor AS award_minor, g.accepted_at
       FROM grants.application a
       JOIN party.organisation o ON o.tenant_id = a.tenant_id AND o.id = a.organisation_id
       JOIN grants.decision d ON d.tenant_id = a.tenant_id AND d.application_id = a.id
       LEFT JOIN grants.agreement g ON g.tenant_id = a.tenant_id AND g.application_id = a.id
      WHERE a.tenant_id = $1 AND a.status = 'submitted' AND d.outcome = 'accepted'
        AND d.released_at IS NOT NULL AND o.name = ANY ($2)`,
    [tenantId, Object.keys(plans)],
  );
  const { rows: policy } = await client.query<{ days: number }>(
    `SELECT days FROM app.retention_policy WHERE tenant_id = $1 AND policy = 'audit'`,
    [tenantId],
  );
  /** As the database keeps a closed request or a decision: the audit period, and a year at least. */
  const keptFrom = (when: Date) =>
    new Date(when.getTime() + Math.max(365, policy[0]?.days ?? 0) * DAY + DAY);

  const instalments = async (applicationId: string) =>
    (
      await client.query<Instalment>(
        `SELECT id, due_on::text AS due_on, amount_minor, basis, condition, paid_on::text AS paid_on
           FROM grants.payment WHERE tenant_id = $1 AND application_id = $2 ORDER BY position`,
        [tenantId, applicationId],
      )
    ).rows;

  const keepFirst = async (grant: Grant, plan: TermsPlan) => {
    const { accepted_at: acceptedAt } = grant;
    if (acceptedAt === null) throw new Error(`${grant.name} has not accepted its agreement.`);
    const payments = await instalments(grant.id);
    const { rows: budget } = await client.query<{
      category: string;
      year: number | null;
      quarter: number | null;
      minor: string;
    }>(
      `SELECT category, year, quarter, coalesce(contracted_minor, planned_minor) AS minor
         FROM grants.budget_line WHERE tenant_id = $1 AND application_id = $2 ORDER BY position`,
      [tenantId, grant.id],
    );
    await insert('grants.original_terms', {
      tenant_id: tenantId,
      application_id: grant.id,
      because: 'agreement',
      fixed_at: acceptedAt,
      starts_on: dateFromNow(plan.starts),
      ends_on: dateFromNow(grant.name === VARIED.group ? VARIED.dates.firstEnd : plan.ends),
      payments: JSON.stringify(
        payments.map((row) => ({
          id: row.id,
          dueOn: row.due_on,
          amountMinor: Number(row.amount_minor),
        })),
      ),
      budget: JSON.stringify(
        budget.map(({ category, year, quarter, minor }) => ({
          category,
          year,
          quarter,
          amountMinor: Number(minor),
        })),
      ),
      created_at: acceptedAt,
    });
  };

  /** An approved variation, asked for by the officer, with its request and decision. */
  const approved = async (
    versionId: string,
    when: { readonly asked: number; readonly approved: number },
    variation: Readonly<Record<string, unknown>>,
  ) => {
    const asked = daysFromNow(when.asked);
    const settled = daysFromNow(when.approved);
    const request = await insert('app.approval_request', {
      tenant_id: tenantId,
      definition_version_id: versionId,
      definition_key: shippedVariationWorkflow.key,
      step_id: 'approve_variation',
      required_approvals: 1,
      requested_by: officer,
      requested_at: asked,
      updated_at: settled,
      status: 'approved',
      closed_by: manager,
      closed_at: settled,
      retain_until: keptFrom(settled),
    });
    await insert('app.approval_decision', {
      tenant_id: tenantId,
      request_id: request,
      decided_by: manager,
      outcome: 'approve',
      decided_at: settled,
      retain_until: keptFrom(settled),
    });
    await insert('grants.variation', {
      tenant_id: tenantId,
      approval_request_id: request,
      status: 'applied',
      settled_at: settled,
      settled_by: manager,
      created_at: asked,
      created_by: officer,
      ...variation,
    });
  };

  const vary = async (grant: Grant, plan: TermsPlan) => {
    const stored = daysFromNow(VARIED.money.asked);
    const definition = await insert('app.workflow_definition', {
      tenant_id: tenantId,
      key: shippedVariationWorkflow.key,
      created_by: officer,
      created_at: stored,
    });
    const version = await insert('app.workflow_definition_version', {
      tenant_id: tenantId,
      definition_id: definition,
      version: 1,
      document: JSON.stringify(shippedVariationWorkflow),
      created_by: officer,
      created_at: stored,
    });

    // More money, on the last instalment and on the budget's first line.
    const before = Number(grant.award_minor);
    const after = before + VARIED.money.moreMinor;
    await client.query(
      `UPDATE grants.payment SET amount_minor = amount_minor + $3
        WHERE tenant_id = $1 AND application_id = $2
          AND position = (SELECT max(position) FROM grants.payment
                           WHERE tenant_id = $1 AND application_id = $2)`,
      [tenantId, grant.id, VARIED.money.moreMinor],
    );
    await client.query(
      `UPDATE grants.budget_line SET contracted_minor = contracted_minor + $3
        WHERE tenant_id = $1 AND application_id = $2 AND position = 1`,
      [tenantId, grant.id, VARIED.money.moreMinor],
    );
    await approved(version, VARIED.money, {
      application_id: grant.id,
      kind: 'change',
      reason: VARIED.money.reason,
      award_before_minor: before,
      award_after_minor: after,
      payments: JSON.stringify(
        (await instalments(grant.id)).map((row) => ({
          id: row.id,
          dueOn: row.due_on,
          amountMinor: Number(row.amount_minor),
          basis: row.basis,
          condition: row.condition,
          paidOn: row.paid_on,
        })),
      ),
    });
    await approved(version, VARIED.dates, {
      application_id: grant.id,
      kind: 'dates',
      reason: VARIED.dates.reason,
      award_before_minor: after,
      award_after_minor: after,
      payments: '[]',
      starts_before: dateFromNow(plan.starts),
      starts_after: dateFromNow(plan.starts),
      ends_before: dateFromNow(VARIED.dates.firstEnd),
      ends_after: dateFromNow(plan.ends),
    });

    const { rows: reports } = await client.query<{ id: string; due_on: string }>(
      `SELECT id, due_on::text AS due_on FROM grants.progress_report
        WHERE tenant_id = $1 AND application_id = $2 AND title = $3`,
      [tenantId, grant.id, VARIED.report.title],
    );
    const [report] = reports;
    if (report === undefined) throw new Error(`${grant.name} owes no ${VARIED.report.title}.`);
    await insert('grants.report_date_change', {
      tenant_id: tenantId,
      report_id: report.id,
      due_before: dateFromNow(VARIED.report.first),
      due_after: report.due_on,
      reason: VARIED.report.reason,
      created_at: daysFromNow(VARIED.report.moved),
      created_by: officer,
    });
  };

  await backdated(
    client,
    [
      ['app.workflow_definition', 'set_created_at'],
      ['app.workflow_definition', 'check_workflow_definition'],
      ['app.workflow_definition_version', 'set_created_at'],
      ['app.workflow_definition_version', 'check_workflow_definition_version'],
      ['app.approval_request', 'check_approval_request'],
      ['app.approval_decision', 'check_approval_decision'],
      ['grants.original_terms', 'set_created_at'],
      ['grants.report_date_change', 'set_created_at'],
    ],
    async () => {
      for (const [name, plan] of Object.entries(plans)) {
        const grant = grants.find((row) => row.name === name);
        if (grant === undefined) throw new Error(`${tenant.name} has no award to ${name}.`);
        await insert('grants.grant_dates', {
          tenant_id: tenantId,
          application_id: grant.id,
          starts_on: dateFromNow(plan.starts),
          ends_on: dateFromNow(plan.ends),
          started_on: plan.started === undefined ? null : dateFromNow(plan.started),
          ended_on: plan.ended === undefined ? null : dateFromNow(plan.ended),
          created_by: manager,
          updated_by: manager,
        });
        if (plan.kept) await keepFirst(grant, plan);
        if (name === VARIED.group) await vary(grant, plan);
      }
    },
  );
}
