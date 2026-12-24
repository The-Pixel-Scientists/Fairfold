// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The demo funder's own work beside its grants (ADR 0074), so Activities
// opens on three years of projects and not an empty page: a digital hub it
// runs itself, a yearly skills week, research, shore cleaning, a network
// for the groups it funds, and two pieces of work still to start. Each has
// what a project gathers: milestones, a team, partners, a budget, costs,
// buying with quotes and approvals, contracts and what is due on them. The
// report then has something in every column.
//
// It leaves work to do: a milestone is late, a project is over its budget,
// a purchase waits for Hannah Bell to approve, another is approved with no
// contract yet, a contract runs out this month and a payment is overdue.
// Callum Armstrong runs the projects and buys for them.
//
// The rows are written as the API would leave them, with their own times,
// past the triggers that stamp now(). Run after writeImpact(), because the
// projects report outcomes, and before writeFunds(), which chooses the funds
// each draws on. The approval workflow is stored as Activities ships it,
// which a test in apps/api checks.

import { defineWorkflow, workflowDefinitionSchema } from '@pixel-scientists/domain/workflow';

import { addOrganisation } from '../wave1/write.ts';
import type { Organisation, PartWriter } from '../wave1/write.ts';
import { holder } from './bank.ts';
import {
  demoActivityWords,
  demoBuyingRules,
  demoProjects,
  demoSupport,
  indicators,
  others,
  programmeActivities,
  sharedCosts,
} from './activities-data.ts';
import type {
  DemoContract,
  DemoProject,
  DemoProjectKey,
  DemoPurchase,
  Member,
  Other,
} from './activities-data.ts';
import { backdated } from './desk.ts';

const DAY = 86_400_000;

/** The approval of a purchase, as modules/dca/src/contracts/buying.ts ships it. */
export const shippedPurchaseWorkflow = workflowDefinitionSchema.parse(
  defineWorkflow({
    key: 'dca.purchase',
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
        label: 'Approve purchase',
        permission: 'dca.purchases.approve',
        approval: 'approve_purchase',
      },
    ],
    approvalSteps: [
      {
        id: 'approve_purchase',
        label: 'Approve a supplier for a purchase',
        approveLabel: 'Approve purchase',
        rejectLabel: 'Reject purchase',
        permission: 'dca.purchases.approve',
        approvers: 1,
        movesMoney: true,
      },
    ],
  }),
);

const isoDay = (time: Date) => time.toISOString().slice(0, 10);

/** The seed's project ids, by key, for the funds they draw on. */
export async function writeActivities(
  writer: PartWriter,
): Promise<ReadonlyMap<DemoProjectKey, string>> {
  const { client, insert, tenantId } = writer;
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() + days * DAY);
  const on = (days: number) => isoDay(at(days));
  const minor = (pounds: number) => pounds * 100;

  const lead = await holder(writer, 'activities_manager');
  const approver = await holder(writer, 'purchasing_approver');
  const { rows: managers } = await client.query<{ id: string }>(
    `SELECT id FROM app.membership
      WHERE tenant_id = $1 AND 'programme_manager' = ANY (roles) AND id <> $2
      ORDER BY created_at, id LIMIT 1`,
    [tenantId, lead],
  );
  const members: Readonly<Record<Member, string>> = {
    lead,
    approver,
    officer: managers[0]?.id ?? lead,
    analyst: writer.member('analyst'),
  };
  const by = { created_by: lead, updated_by: lead };
  const times = (days: number) => ({ created_at: at(days), updated_at: at(days) });

  const { rows: programmes } = await client.query<{ id: string; title: string }>(
    'SELECT id, title FROM grants.programme WHERE tenant_id = $1',
    [tenantId],
  );
  const { rows: frameworks } = await client.query<{ id: string }>(
    'SELECT id FROM impact.framework WHERE tenant_id = $1 AND archived_at IS NULL ORDER BY created_at LIMIT 1',
    [tenantId],
  );
  const framework = frameworks[0]?.id;
  if (framework === undefined) throw new Error('The demo funder has no framework in Impact.');

  const ids = new Map<DemoProjectKey, string>();
  const stamps = (table: string, ...names: string[]) => names.map((name) => [table, name] as const);
  await backdated(
    client,
    [
      ...stamps('dca.settings', 'set_updated_at'),
      ...stamps('dca.project', 'set_created_at', 'set_updated_at', 'check_project'),
      ...stamps('dca.milestone', 'set_created_at', 'set_updated_at'),
      ...stamps('dca.team_member', 'set_created_at'),
      ...stamps('dca.partner', 'set_created_at'),
      ...stamps('dca.budget_line', 'set_created_at'),
      ...stamps('dca.cost', 'set_created_at'),
      ...stamps('dca.purchase', 'set_created_at', 'set_updated_at'),
      ...stamps('dca.quote', 'set_created_at', 'check_purchase_settled'),
      ...stamps('dca.purchase_approval', 'set_created_at', 'check_approval_link'),
      ...stamps('dca.contract', 'set_created_at', 'set_updated_at'),
      ...stamps('dca.contract_payment', 'set_created_at', 'set_updated_at'),
      ...stamps('dca.support', 'set_created_at', 'set_updated_at'),
      ...stamps('dca.shared_cost', 'set_created_at', 'set_updated_at'),
      ...stamps('impact.result', 'set_created_at', 'set_updated_at'),
      ...stamps('app.workflow_definition', 'set_created_at', 'check_workflow_definition'),
      ...stamps(
        'app.workflow_definition_version',
        'set_created_at',
        'check_workflow_definition_version',
      ),
      ...stamps('app.approval_request', 'check_approval_request'),
      ...stamps('app.approval_decision', 'check_approval_decision'),
    ],
    async () => {
      await insert('dca.settings', {
        tenant_id: tenantId,
        words: JSON.stringify(demoActivityWords),
        buying_rules: JSON.stringify(demoBuyingRules),
        programme_activities: JSON.stringify(
          Object.fromEntries(
            programmes.flatMap(({ id, title }) =>
              programmeActivities[title] === undefined ? [] : [[id, programmeActivities[title]]],
            ),
          ),
        ),
        warn_days: 30,
        updated_by: lead,
        updated_at: at(-1_080),
      });

      const parties = new Map<Other, string>();
      for (const [key, organisation] of Object.entries(others) as [Other, Organisation][]) {
        parties.set(key, await addOrganisation(writer, organisation));
      }
      const party = (key: Other) => parties.get(key);

      const definitionId = await insert('app.workflow_definition', {
        tenant_id: tenantId,
        key: shippedPurchaseWorkflow.key,
        created_by: lead,
        created_at: at(-1_080),
      });
      const versionId = await insert('app.workflow_definition_version', {
        tenant_id: tenantId,
        definition_id: definitionId,
        version: 1,
        document: JSON.stringify(shippedPurchaseWorkflow),
        created_by: lead,
        created_at: at(-1_080),
      });

      const writeContract = async (
        projectId: string,
        purchaseId: string | null,
        contract: DemoContract,
      ) => {
        const contractId = await insert('dca.contract', {
          tenant_id: tenantId,
          project_id: projectId,
          purchase_id: purchaseId,
          supplier_party_id: party(contract.supplier),
          reference: contract.reference,
          title: contract.title,
          category_key: contract.category,
          value_minor: minor(contract.pounds),
          currency: 'GBP',
          signed_on: on(contract.signed),
          starts_on: on(contract.starts),
          ends_on: on(contract.ends),
          notice_days: contract.notice ?? null,
          renews: contract.renews ?? false,
          warnings: contract.warnings ?? [],
          reason: contract.reason ?? '',
          ended_on: contract.ended === undefined ? null : on(contract.ended[0]),
          end_note: contract.ended?.[1] ?? '',
          ...by,
          ...times(contract.signed + 1),
        });
        for (const [index, [days, pounds, paid, what]] of contract.payments.entries()) {
          await insert('dca.contract_payment', {
            tenant_id: tenantId,
            contract_id: contractId,
            description: what ?? '',
            due_on: on(days),
            amount_minor: minor(pounds),
            status: paid ? 'paid' : 'planned',
            paid_on: paid ? on(days + 3) : null,
            reference: paid ? `${contract.reference}/${String(index + 1)}` : null,
            ...by,
            ...times(contract.signed + 1),
          });
        }
      };

      const writePurchase = async (projectId: string, purchase: DemoPurchase) => {
        const purchaseId = await insert('dca.purchase', {
          tenant_id: tenantId,
          project_id: projectId,
          title: purchase.title,
          need: purchase.need,
          category_key: purchase.category,
          estimate_minor: minor(purchase.estimate),
          needed_by: purchase.neededBy === undefined ? null : on(purchase.neededBy),
          cancelled_at: purchase.cancelled === undefined ? null : at(purchase.cancelled[0]),
          cancelled_by: purchase.cancelled === undefined ? null : lead,
          cancel_reason: purchase.cancelled?.[1] ?? '',
          ...by,
          ...times(purchase.asked),
        });
        const quotes: string[] = [];
        for (const [supplier, pounds, received, validUntil, note] of purchase.quotes) {
          quotes.push(
            await insert('dca.quote', {
              tenant_id: tenantId,
              purchase_id: purchaseId,
              supplier_party_id: party(supplier),
              amount_minor: minor(pounds),
              received_on: on(received),
              valid_until: validUntil === undefined ? null : on(validUntil),
              note: note ?? '',
              created_by: lead,
              created_at: at(received),
            }),
          );
        }
        const { put } = purchase;
        if (put !== undefined) {
          const settled = put.outcome === 'waiting' ? null : at(put.days + 3);
          const kept =
            settled === null
              ? {}
              : { retain_until: isoDay(new Date(settled.getTime() + 2557 * DAY)) };
          const requestId = await insert('app.approval_request', {
            tenant_id: tenantId,
            definition_version_id: versionId,
            definition_key: shippedPurchaseWorkflow.key,
            step_id: 'approve_purchase',
            required_approvals: 1,
            requested_by: lead,
            requested_at: at(put.days),
            updated_at: settled ?? at(put.days),
            ...(settled === null
              ? {}
              : { status: put.outcome, closed_by: approver, closed_at: settled, ...kept }),
          });
          if (settled !== null) {
            await insert('app.approval_decision', {
              tenant_id: tenantId,
              request_id: requestId,
              decided_by: approver,
              ...(put.outcome === 'approved'
                ? { outcome: 'approve' }
                : { outcome: 'reject', reason_code: 'missing_evidence' }),
              decided_at: settled,
              ...kept,
            });
          }
          await insert('dca.purchase_approval', {
            tenant_id: tenantId,
            purchase_id: purchaseId,
            quote_id: quotes[put.quote],
            amount_minor: minor(purchase.quotes[put.quote]?.[1] ?? 0),
            quotes_held: purchase.quotes.length,
            quotes_wanted: put.wanted,
            warnings: put.warnings ?? [],
            reason: put.reason,
            approval_request_id: requestId,
            created_by: lead,
            created_at: at(put.days),
            ...(settled === null
              ? {}
              : {
                  status: put.outcome === 'approved' ? 'applied' : 'rejected',
                  settled_at: settled,
                  settled_by: approver,
                }),
          });
        }
        if (purchase.contract !== undefined) {
          await writeContract(projectId, purchaseId, purchase.contract);
        }
      };

      for (const [key, project] of Object.entries(demoProjects) as [
        DemoProjectKey,
        DemoProject,
      ][]) {
        const begun = Math.min(project.starts - 25, -16);
        const written = times(begun);
        const projectId = await insert('dca.project', {
          tenant_id: tenantId,
          reference: project.reference,
          name: project.name,
          summary: project.summary,
          kind_key: project.kind,
          stage_key: project.stage,
          activity_key: project.activity,
          lead_id: lead,
          starts_on: on(project.starts),
          ends_on: on(project.ends),
          currency: 'GBP',
          framework_ids: project.framework === true ? [framework] : [],
          ...by,
          ...written,
        });
        ids.set(key, projectId);
        const under = { tenant_id: tenantId, project_id: projectId };
        for (const [index, [category_key, description, pounds]] of (
          project.budget ?? []
        ).entries()) {
          await insert('dca.budget_line', {
            ...under,
            category_key,
            description,
            amount_minor: minor(pounds),
            position: index,
            created_by: lead,
            created_at: at(begun),
          });
        }
        for (const [name, due, done, note] of project.milestones ?? []) {
          await insert('dca.milestone', {
            ...under,
            name,
            due_on: on(due),
            done_on: done === null ? null : on(done),
            note: note ?? '',
            ...by,
            ...written,
          });
        }
        for (const [member, role_key] of project.team ?? []) {
          await insert('dca.team_member', {
            ...under,
            membership_id: members[member],
            role_key,
            from_on: on(project.starts),
            created_by: lead,
            created_at: at(begun),
          });
        }
        for (const [partner, role_key, note] of project.partners ?? []) {
          await insert('dca.partner', {
            ...under,
            party_id: party(partner),
            role_key,
            note: note ?? '',
            created_by: lead,
            created_at: at(begun),
          });
        }
        for (const [category_key, description, days, pounds] of project.costs ?? []) {
          await insert('dca.cost', {
            ...under,
            category_key,
            description,
            spent_on: on(days),
            amount_minor: minor(pounds),
            created_by: lead,
            created_at: at(days + 2),
          });
        }
        for (const purchase of project.purchases ?? []) await writePurchase(projectId, purchase);
        for (const contract of project.contracts ?? []) {
          await writeContract(projectId, null, contract);
        }
        await writeResults(writer, projectId, framework, project.results ?? [], lead);
        if (project.closed !== undefined) {
          const [days, note] = project.closed;
          await client.query(
            `UPDATE dca.project
                SET closed_at = $2, closed_by = $3, close_note = $4, updated_at = $2
              WHERE id = $1`,
            [projectId, at(days), lead, note],
          );
        }
      }

      // Shared costs for this financial year so far, and the two before it.
      const thisYear = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
      for (const [name, basis, amounts] of sharedCosts) {
        for (const [back, pounds] of amounts.entries()) {
          await insert('dca.shared_cost', {
            tenant_id: tenantId,
            name,
            year_starts_on: `${String(thisYear - back)}-04-01`,
            amount_minor: minor(pounds),
            currency: 'GBP',
            basis,
            ...by,
            ...times(back === 0 ? -20 : -20 - back * 365),
          });
        }
      }
      await writeSupport(writer, ids.get('network') ?? null, members);
      // The check on a rejection waits for the end of the transaction, which a trigger cannot be put back before.
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      await client.query('SET CONSTRAINTS ALL DEFERRED');
    },
  );
  return ids;
}

/** What the project achieved, a quarter at a time, as its results in Impact. */
async function writeResults(
  { client, insert, tenantId }: PartWriter,
  projectId: string,
  frameworkId: string,
  results: NonNullable<DemoProject['results']>,
  recorder: string,
): Promise<void> {
  if (results.length === 0) return;
  const { rows } = await client.query<{ id: string; name: string }>(
    'SELECT id, name FROM impact.indicator WHERE framework_id = $1',
    [frameworkId],
  );
  const now = new Date();
  const quarter = (back: number) =>
    new Date(Date.UTC(now.getUTCFullYear(), (Math.floor(now.getUTCMonth() / 3) - back) * 3, 1));
  for (const [key, back, value, note] of results) {
    const indicator = rows.find(({ name }) => name === indicators[key]);
    if (indicator === undefined) throw new Error(`The demo framework has no indicator ${key}.`);
    const ends = new Date(quarter(back - 1).getTime() - DAY);
    const recorded = new Date(ends.getTime() + 9 * DAY);
    await insert('impact.result', {
      tenant_id: tenantId,
      framework_id: frameworkId,
      indicator_id: indicator.id,
      project_id: projectId,
      source: 'project',
      period_start: isoDay(quarter(back)),
      period_end: isoDay(ends),
      value,
      note: note ?? '',
      recorded_by: recorder,
      updated_by: recorder,
      created_at: recorded < now ? recorded : now,
      updated_at: recorded < now ? recorded : now,
    });
  }
}

/** Two and a half years of help to groups with grants, a few times a month. */
async function writeSupport(
  { client, insert, tenantId }: PartWriter,
  networkId: string | null,
  members: Readonly<Record<Member, string>>,
): Promise<void> {
  // Spread over the groups by a hash of each award, so every seed gives the same mix.
  const { rows: awards } = await client.query<{
    id: string;
    organisation_id: string;
    released_at: Date;
  }>(
    `SELECT a.id, a.organisation_id, d.released_at
       FROM grants.decision d
       JOIN grants.application a ON a.tenant_id = d.tenant_id AND a.id = d.application_id
      WHERE d.tenant_id = $1 AND d.outcome = 'accepted' AND a.organisation_id IS NOT NULL
        AND d.released_at > now() - interval '900 days'
        AND d.released_at < now() - interval '30 days'
      ORDER BY hashtext(d.application_id::text), d.application_id
      LIMIT 74`,
    [tenantId],
  );
  const givers = [members.officer, members.lead, members.officer, members.approver];
  for (const [index, award] of awards.entries()) {
    const [kind = 'advice', minutes = 30, note = ''] =
      demoSupport[(index * 7) % demoSupport.length] ?? [];
    const last = Date.now() - 3 * DAY;
    const given = new Date(
      Math.min(award.released_at.getTime() + (20 + ((index * 41) % 190)) * DAY, last),
    );
    const giver = givers[index % givers.length];
    await insert('dca.support', {
      tenant_id: tenantId,
      grantee_party_id: award.organisation_id,
      grant_id: award.id,
      project_id: kind === 'training' || kind === 'introductions' ? networkId : null,
      kind_key: kind,
      given_on: isoDay(given),
      minutes,
      given_by: giver,
      note,
      created_by: giver,
      updated_by: giver,
      created_at: given,
      updated_at: given,
    });
  }
}
