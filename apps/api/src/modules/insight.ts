// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The insight module's composition (ADR 0016): its routes, built from the
// platform's dependencies. Every handler runs in the request's transaction, so
// row-level security keeps each answer in the caller's tenant, and the
// platform has checked the module switch, the permission and the step-up
// window before it runs.
//
// Grants' own server counts the equality monitoring answers in that same
// transaction, and the count goes straight to insight's suppression function
// (ADR 0032). The warehouse's rows come from the modules' contributions,
// through the classification filter, so a report reads public and internal
// columns only.
//
// Publications are prepared in two steps. The route inserts a `preparing` run
// and queues one job holding its id (migration 0118's queue). The worker's job
// builds the output from grants' 360Giving build or committed figures for the
// period, which read released decisions only, stores it as a job's output file
// and marks the run `prepared`. A named member marks it submitted, separately
// (architecture rule 9). The job reads grants in its own tenant transaction as
// `app_worker`, with the reads migration 0120 grants it. A run that cannot be
// built ends `failed` with a code, and then nothing is stored.

import { classification } from '@pixel-scientists/db/classification';
import { tenantRoleRows, theMember, type Transaction } from '@pixel-scientists/db';
import type { DB as InsightTables } from '@pixel-scientists/db/generated/insight';
import { defineQueue, JobError, sendJob } from '@pixel-scientists/db/jobs';
import { idSchema } from '@pixel-scientists/domain';
import { insightRoutes as routes } from '@pixel-scientists/insight/contracts';
import {
  insightHandlers,
  preparePublication,
  PUBLICATION_PREPARE_QUEUE,
  regulatoryHandlers,
  scanReportSchedules,
  sendReportEmail,
  type InsightDependencies,
  type Reader,
  type WarehouseRead,
  type WarehouseRow,
} from '@pixel-scientists/insight/server';
import {
  funderRolesFrom,
  moduleIds,
  permissionsFor,
  switchableModuleIds,
  type ModuleId,
} from '@pixel-scientists/domain/platform';
import {
  opensTable,
  warehouseColumns,
  warehouseTables,
  type WarehouseTableName,
} from '@pixel-scientists/domain/warehouse';
import {
  monitoringCounts,
  monitoringRounds,
  publicationFigures,
  publicationThreeSixtyGiving,
  scoresOpenTo,
} from '@pixel-scientists/grants/server';
import { fieldWarehouse } from '@pixel-scientists/field/server';
import { financeWarehouse } from '@pixel-scientists/finance/server';
import { finderWarehouse } from '@pixel-scientists/finder/server';
import { dcaWarehouse } from '@pixel-scientists/dca/server';
import { fundraisingWarehouse } from '@pixel-scientists/fundraising/server';
import { fundsWarehouse } from '@pixel-scientists/funds/server';
import { governanceWarehouse } from '@pixel-scientists/governance/server';
import { casesWarehouse } from '@pixel-scientists/cases/server';
import { connectWarehouse } from '@pixel-scientists/connect/server';
import { crmWarehouse } from '@pixel-scientists/crm/server';
import { assureWarehouse } from '@pixel-scientists/assure/server';
import { privacyWarehouse } from '@pixel-scientists/privacy/server';
import { engageWarehouse } from '@pixel-scientists/engage/server';
import { passportWarehouse } from '@pixel-scientists/passport/server';
import { atlasWarehouse } from '@pixel-scientists/atlas/server';
import { impactWarehouse } from '@pixel-scientists/impact/server';
import { membershipWarehouse } from '@pixel-scientists/membership/server';
import { partyWarehouse } from '@pixel-scientists/party/server';
import {
  peopleWarehouse,
  recruitmentMonitoringCounts,
  recruitmentMonitoringYears,
  recruitmentYearOf,
} from '@pixel-scientists/people/server';
import { volunteersWarehouse } from '@pixel-scientists/volunteers/server';

import { z } from 'zod';

import { recordAudit } from '../audit/writer.ts';
import type { TenantTransaction } from '../database.ts';
import { consoleLink, memberContact } from '../platform/members/contact.ts';
import { settingsTables } from '../platform/settings/tables.ts';
import { tenantWording } from '../platform/settings/wording.ts';
import type { Contribution } from '../platform/warehouse/snapshot.ts';
import { route } from '../routes/register.ts';
import { changeOf, type LastChange } from '../routes/stale.ts';
import { jobActor } from '../worker/job-actor.ts';
import { memberNames } from '../platform/members/names.ts';
import type { ModuleJob } from '../worker/registry.ts';
import { formsWarehouse } from './forms-warehouse.ts';
import { grantsWarehouseWithPayments } from './grants-warehouse.ts';
import { settingsChange } from './last-changes.ts';
import type { ModuleFactory } from './types.ts';

/** A dashboard, which only the member who made it changes. Anybody else's save is the handler's to answer. */
const dashboardChange: { lastChange: LastChange } = {
  lastChange: async (tx, { dashboardId = '' }) => {
    const row = await (tx as unknown as Transaction<InsightTables>)
      .selectFrom('insight.dashboard')
      .select('updated_at')
      .where('id', '=', dashboardId)
      .where('created_by', '=', theMember)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/** The member's own schedule for emailing a report. */
const scheduleChange: { lastChange: LastChange } = {
  lastChange: async (tx, { reportId = '' }) => {
    const row = await (tx as unknown as Transaction<InsightTables>)
      .selectFrom('insight.report_schedule')
      .select('updated_at')
      .where('report_id', '=', reportId)
      .where('created_by', '=', theMember)
      .forUpdate()
      .executeTakeFirst();
    return row?.updated_at ?? null;
  },
};

/** What a report may read, from each tool that feeds the warehouse. */
export const reportContributions: readonly Contribution[] = [
  partyWarehouse,
  grantsWarehouseWithPayments,
  formsWarehouse,
  impactWarehouse,
  financeWarehouse,
  governanceWarehouse,
  crmWarehouse,
  assureWarehouse,
  privacyWarehouse,
  engageWarehouse,
  fundsWarehouse,
  volunteersWarehouse,
  fieldWarehouse,
  passportWarehouse,
  peopleWarehouse,
  membershipWarehouse,
  casesWarehouse,
  atlasWarehouse,
  connectWarehouse,
  finderWarehouse,
  dcaWarehouse,
  fundraisingWarehouse,
];

/** The publication preparation queue (migration 0118): a run's id and nothing else. */
export const publicationQueue = defineQueue(
  PUBLICATION_PREPARE_QUEUE,
  'tenant',
  z.strictObject({ runId: idSchema }),
);

const PREPARE_PERMISSION = 'insight.publications.manage';

const scalar = (value: unknown): WarehouseRow[string] =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? value
    : null;

/** The rows of a table that one member may read, where that is not all of them. */
type OpenTo = (
  tx: TenantTransaction,
  membershipId: string,
  rows: readonly Readonly<Record<string, unknown>>[],
) => Promise<readonly Readonly<Record<string, unknown>>[]>;

const openTo: Partial<Record<WarehouseTableName, OpenTo>> = { grants_score: scoresOpenTo };

/** A warehouse table's rows that a member's role opens, with the columns its data contract lets through, for a tenant that has its tool on. */
async function warehouseRows(
  tx: TenantTransaction,
  table: WarehouseTableName,
  reader: Reader,
): Promise<WarehouseRead> {
  const { module } = warehouseTables[table];
  const read = reportContributions.find(
    (contribution) => contribution.module === module && Object.hasOwn(contribution.tables, table),
  )?.tables[table];
  if (read === undefined) return { status: 'unavailable' };

  const db = settingsTables(tx);
  if ((switchableModuleIds as readonly string[]).includes(module)) {
    const switched = await db
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', module)
      .executeTakeFirst();
    if (switched?.enabled !== true) return { status: 'off' };
  }
  if (!opensTable(table, reader.permissions)) return { status: 'closed' };
  const tenant = await db
    .selectFrom('app.tenant')
    .select(['timezone', 'fiscal_year_start_month'])
    .executeTakeFirstOrThrow();
  const columns = warehouseColumns(table, classification);
  const all = await read(tx, {
    timezone: tenant.timezone,
    fiscalYearStartMonth: tenant.fiscal_year_start_month,
  });
  const rows = (await openTo[table]?.(tx, reader.id, all)) ?? all;
  return {
    status: 'rows',
    columns,
    rows: rows.map((row) =>
      Object.fromEntries(
        columns.map((column) => [
          column,
          column === 'source_module' ? module : scalar(row[column]),
        ]),
      ),
    ),
    leftOut: rows.length < all.length,
  };
}

/** Migration 0312's queues: the hourly scan holds a slot, the send one email row's id. */
export const reportScheduleScanQueue = defineQueue(
  'insight.report_schedule_scan',
  'tenant',
  z.strictObject({ slot: idSchema }),
);

export const reportEmailSendQueue = defineQueue(
  'insight.report_email_send',
  'tenant',
  z.strictObject({ reportEmailId: idSchema }),
);

/** Mail server failures worth another try. */
const TRANSIENT = new Set(['connection_failed', 'timeout']);

type Members = {
  'app.tenant_module': { module: string; enabled: boolean };
};

/** Whether a tool is on for the tenant, as its routes need. */
async function toolOn(tx: TenantTransaction, module: 'insight' | 'people'): Promise<boolean> {
  const row = await tx
    .$extendTables<Members>()
    .selectFrom('app.tenant_module')
    .select('enabled')
    .where('module', '=', module)
    .executeTakeFirst();
  return row?.enabled === true;
}

/** Every tool on for the tenant, with those that cannot be switched off. */
async function toolsOn(tx: TenantTransaction): Promise<ReadonlySet<ModuleId>> {
  const rows = await tx
    .$extendTables<Members>()
    .selectFrom('app.tenant_module')
    .select('module')
    .where('enabled', '=', true)
    .execute();
  const on = new Set(rows.map(({ module }) => module));
  const switchable: readonly string[] = switchableModuleIds;
  return new Set(moduleIds.filter((id) => !switchable.includes(id) || on.has(id)));
}

/**
 * Equality counts for a report: a round's from Grants, or a year of
 * recruitment's from Recruitment (ADR 0077). A report counts one or the
 * other, and either goes straight to the suppression function.
 */
const equalityCounts: InsightDependencies['monitoringCounts'] = async (tx, ids) => {
  const [id] = ids;
  if (id === undefined || recruitmentYearOf(id) === null) return monitoringCounts(tx, ids);
  if (!(await toolOn(tx, 'people'))) return { status: 'recruitment_off' };
  const counted = await recruitmentMonitoringCounts(tx, id, new Date());
  return { status: 'counted', rounds: counted === null ? [] : [counted] };
};

/** What a report can count: Grants' rounds, then each year of recruitment that is over. */
const equalityRounds: InsightDependencies['monitoringRounds'] = async (tx) => {
  const listed = await monitoringRounds(tx);
  if (!(await toolOn(tx, 'people'))) return listed;
  const years = (await recruitmentMonitoringYears(tx, new Date())).map((year) => ({
    id: year.id,
    title: year.title,
    programmeTitle: 'Recruitment',
    closesAt: year.endedAt,
  }));
  const rounds = listed.status === 'listed' ? listed.rounds : [];
  return { status: 'listed', rounds: [...years, ...rounds].slice(0, 500) };
};

export const insightComposition: ModuleFactory = ({ jobOutputs, jobs, mail, platform }) => {
  const insight = insightHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    monitoringCounts: equalityCounts,
    monitoringRounds: equalityRounds,
    tenantWords: async (tx) => {
      const { id } = await settingsTables(tx)
        .selectFrom('app.tenant')
        .select('id')
        .executeTakeFirstOrThrow();
      return (await tenantWording(tx, id)).wording;
    },
    warehouseRows,
    toolsOn,
  });
  const publications = regulatoryHandlers({
    notFound: platform.notFound,
    refuse: platform.refuse,
    sendPrepareJob: async (tx, runId, requester) => {
      await sendJob(
        tx,
        publicationQueue,
        { runId },
        { sender: jobs, requestId: requester.requestId, causingUserId: requester.membershipId },
        { singletonOn: ['runId'] },
      );
    },
    memberNames,
  });

  const prepare = preparePublication({
    sources: {
      threeSixtyGiving: publicationThreeSixtyGiving,
      committedFigures: publicationFigures,
    },
    storeOutput: (tx, output, createdBy) => jobOutputs.store(tx, { ...output, createdBy }),
    mayPrepare: async (tx, membershipId) => {
      const member = await tx
        .$extendTables<{ 'app.membership': { id: string; roles: string[]; status: string } }>()
        .selectFrom('app.membership')
        .select(['status', 'roles'])
        .where('id', '=', membershipId)
        .executeTakeFirst();
      return (
        member?.status === 'active' &&
        permissionsFor(member.roles, 'console', funderRolesFrom(await tenantRoleRows(tx))).some(
          (held) => held === PREPARE_PERMISSION,
        )
      );
    },
  });
  const publicationJob: ModuleJob = {
    queue: publicationQueue,
    handler: async (trx, job) => {
      const payload = publicationQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await prepare(trx, {
        runId: payload.data.runId,
        audit: (event) => recordAudit(trx, jobActor(job), event),
        recordsFailure: job.recordsFailure,
      });
      if (outcome === 'missing') throw new JobError('not_found');
    },
  };

  const scheduleScanJob: ModuleJob = {
    queue: reportScheduleScanQueue,
    handler: async (trx, job) => {
      if (!reportScheduleScanQueue.data.safeParse(job.data).success) {
        throw new JobError('invalid_payload');
      }
      if (!(await toolOn(trx, 'insight'))) return;
      await scanReportSchedules(trx, async (tx, reportEmailId) => {
        await sendJob(tx, reportEmailSendQueue, { reportEmailId }, job.context, {
          singletonOn: ['reportEmailId'],
        });
      });
    },
  };
  const sendEmail = sendReportEmail({
    // A member whose role no longer reads reports is not sent even the report's name.
    recipient: (tx, membershipId) => memberContact(tx, membershipId, 'insight.reports.read'),
    send: (email) => mail.sender.send(email),
    transient: (code) => TRANSIENT.has(code),
    reportLink: (tx, reportId) =>
      consoleLink(tx, mail.consoleAddress ?? null, `/insight?view=report&id=${reportId}`),
  });
  const emailSendJob: ModuleJob = {
    queue: reportEmailSendQueue,
    handler: async (trx, job) => {
      const payload = reportEmailSendQueue.data.safeParse(job.data);
      if (!payload.success) throw new JobError('invalid_payload');
      const outcome = await sendEmail(trx, {
        reportEmailId: payload.data.reportEmailId,
        requestId: job.context.requestId,
      });
      if (outcome === 'missing') throw new JobError('not_found');
      if (outcome === 'retry') throw new JobError('internal');
    },
  };

  return {
    routes: [
      route(routes.listReportDefinitions, insight.listReportDefinitions),
      route(routes.getReportDefinition, insight.getReportDefinition),
      route(routes.createReportDefinition, insight.createReportDefinition, {
        replay: ({ tx, context, id }) =>
          insight.getReportDefinition({
            tx,
            context,
            input: { params: { reportId: platform.created(id) } },
          }),
      }),
      route(
        routes.updateReportDefinition,
        insight.updateReportDefinition,
        changeOf('insight.report_definition', 'reportId'),
      ),
      route(routes.archiveReportDefinition, insight.archiveReportDefinition),
      route(routes.runReport, insight.runReport),
      route(routes.getReportRun, insight.getReportRun),
      route(routes.runMonitoringReport, insight.runMonitoringReport),
      route(routes.downloadMonitoringReport, insight.downloadMonitoringReport),
      route(routes.listMonitoringRounds, insight.listMonitoringRounds),
      route(routes.getMonitoringReportRun, insight.getMonitoringReportRun),
      route(routes.listPublicationRuns, publications.listPublicationRuns),
      route(routes.preparePublicationRun, publications.preparePublicationRun, {
        replay: ({ tx, context, id }) =>
          publications.getPublicationRun({
            tx,
            context,
            input: { params: { runId: platform.created(id) } },
          }),
      }),
      route(routes.getPublicationRun, publications.getPublicationRun),
      route(routes.markPublicationRunSubmitted, publications.markPublicationRunSubmitted),
      // The file service sends only a clean job output, checks its hash and records the read.
      route(routes.downloadPublicationRun, async ({ tx, context, input }) =>
        context.files.sendOutput(await publications.publicationRunOutput(tx, input.params.runId)),
      ),
      route(routes.getDisclosureRule, insight.getDisclosureRule),
      route(
        routes.updateDisclosureRule,
        insight.updateDisclosureRule,
        settingsChange('insight.disclosure_rule'),
      ),
      route(routes.listDataContracts, insight.listDataContracts),
      route(routes.listDashboards, insight.listDashboards),
      route(routes.listDashboardTeams, insight.listDashboardTeams),
      route(routes.getDashboard, insight.getDashboard),
      route(routes.createDashboard, insight.createDashboard, {
        replay: ({ tx, context, id }) =>
          insight.getDashboard({
            tx,
            context,
            input: { params: { dashboardId: platform.created(id) } },
          }),
      }),
      route(routes.updateDashboard, insight.updateDashboard, dashboardChange),
      route(routes.removeDashboard, insight.removeDashboard),
      route(routes.listReadyMadeDashboards, insight.listReadyMadeDashboards),
      route(routes.openReadyMadeDashboard, insight.openReadyMadeDashboard),
      route(routes.copyReadyMadeDashboard, insight.copyReadyMadeDashboard, {
        replay: ({ tx, context, id }) =>
          insight.getDashboard({
            tx,
            context,
            input: { params: { dashboardId: platform.created(id) } },
          }),
      }),
      route(routes.listColumnValues, insight.listColumnValues),
      route(routes.getReportSchedule, insight.getReportSchedule),
      route(routes.saveReportSchedule, insight.saveReportSchedule, scheduleChange),
      route(routes.removeReportSchedule, insight.removeReportSchedule),
    ],
    jobs: [publicationJob, scheduleScanJob, emailSendJob],
  };
};
