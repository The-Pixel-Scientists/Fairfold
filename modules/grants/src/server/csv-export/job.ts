// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Making a saved view's CSV file for the worker's export job (ADR 0009,
// "Jobs that act for a user"; S12-49). The job holds a job request's id and
// nothing else; the request holds the requester, the view's id and the
// field list the API allowed. The stored list is a ceiling, never the
// source: this checks the requester again, resolves the view again under
// their current access, finds the rows again and computes the field list
// again from the data. If the requester lost a permission, the view is gone
// or no longer usable, or the list now holds a field the request did not, it
// makes nothing and ends `failed` with a code. Delivery is at least once, so
// a request that is no longer queued is left alone. Making a file changes no
// record (rule 9).

import { attempt, tenantRoleRows, type AuditChanges } from '@pixel-scientists/db';
import {
  funderRolesFrom,
  permissionsFor,
  todayIn,
  type Permission,
} from '@pixel-scientists/domain/platform';
import {
  csvExportRequestSchema,
  EXPORT_READ_PERMISSION,
  REQUESTER_CANNOT_READ,
} from '../../contracts/index.ts';
import type { Tx } from '../programme/tables.ts';
import type { CsvExportJobDependencies } from './context.ts';
import { CSV_EXPORT_KIND, viewForExport } from './request.ts';
import { exportCells, exportPlan, matchingRows } from './rows.ts';
import { csvExportDb } from './tables.ts';

/** The failure codes this job ends with: the worker's closed list, and the export's own. */
export type CsvExportFailure =
  | 'not_found'
  | 'precondition_failed'
  | 'invalid_payload'
  | 'internal'
  | typeof REQUESTER_CANNOT_READ;

const filtersSchema = csvExportRequestSchema;

export interface CsvExportJob {
  readonly jobRequestId: string;
  /**
   * Records an event in the job's transaction as the job: the system, the job id and the member
   * whose request caused it. The platform binds it, so the actor is never this code's choice.
   */
  readonly audit: (event: {
    readonly action: 'platform.document.generated';
    readonly entityId: string;
    readonly changes: AuditChanges;
  }) => Promise<void>;
  /** Logs the error behind a failure this job records on the request, keeping nothing that can hold a value. */
  readonly recordsFailure?: ((code: string, error?: unknown) => void) | undefined;
}

/**
 * `done`: the file is made, the request failed for good, or it was left alone (grants is off, or
 * the request was not queued). `missing`: no such request in this tenant.
 */
export type CsvExportOutcome = 'done' | 'missing';

export function makeCsvExport(deps: CsvExportJobDependencies) {
  return async (tx: Tx, job: CsvExportJob): Promise<CsvExportOutcome> => {
    const db = csvExportDb(tx);
    // A module that is off keeps its data and makes nothing; the request stays queued (ADR 0024).
    const grants = await db
      .selectFrom('app.tenant_module')
      .select('enabled')
      .where('module', '=', 'grants')
      .executeTakeFirst();
    if (grants?.enabled !== true) return 'done';

    const request = await db
      .selectFrom('app.job_request')
      .select(['status', 'filters', 'field_ids', 'requested_by'])
      .where('id', '=', job.jobRequestId)
      .where('kind', '=', CSV_EXPORT_KIND)
      .forUpdate()
      .executeTakeFirst();
    if (request === undefined) return 'missing';
    if (request.status !== 'queued') return 'done';
    await db
      .updateTable('app.job_request')
      .set({ status: 'running' })
      .where('id', '=', job.jobRequestId)
      .execute();

    // Nothing but the code is kept: no value, name or library message.
    const fail = async (code: CsvExportFailure): Promise<'done'> => {
      await db
        .updateTable('app.job_request')
        .set({ status: 'failed', failure_code: code })
        .where('id', '=', job.jobRequestId)
        .execute();
      await job.audit({
        action: 'platform.document.generated',
        entityId: job.jobRequestId,
        changes: { 'app.job_request.failure_code': { after: code } },
      });
      return 'done';
    };
    /** Nothing broke: what was asked is not allowed, or is no longer there. */
    const refuse = (code: CsvExportFailure): Promise<'done'> => {
      job.recordsFailure?.(code);
      return fail(code);
    };

    const filters = filtersSchema.safeParse(request.filters);
    if (!filters.success) return refuse('invalid_payload');
    const member = await db
      .selectFrom('app.membership')
      .select(['status', 'roles'])
      .where('id', '=', request.requested_by)
      .executeTakeFirst();
    const permissions = new Set<Permission>(
      member?.status === 'active'
        ? permissionsFor(member.roles, 'console', funderRolesFrom(await tenantRoleRows(tx)))
        : [],
    );
    if (
      !permissions.has('grants.applications.export') ||
      !permissions.has(EXPORT_READ_PERMISSION)
    ) {
      return refuse(REQUESTER_CANNOT_READ);
    }
    const view = await viewForExport(tx, permissions, filters.data.viewId);
    if (view === 'not_found') return refuse('not_found');
    if (view === 'forbidden') return refuse(REQUESTER_CANNOT_READ);
    if (view === 'unusable') return refuse('precondition_failed');
    const rows = await matchingRows(tx, view.filter);
    if (rows === undefined) return refuse('precondition_failed');
    const plan = exportPlan(view, rows);
    const allowed = new Set(request.field_ids);
    if (plan.fieldIds.some((id) => !allowed.has(id))) return refuse('precondition_failed');

    // Making the file runs in a savepoint: if the data or the writer fails, nothing of it stays,
    // and the request ends `failed` in the same commit, with no message from the failure.
    const made = await attempt(
      tx,
      async () => {
        const timeZone = await deps.tenantTimeZone(tx, await tenantOf(tx));
        const cells = await exportCells(tx, view, rows, timeZone);
        const fileId = await deps.store(tx, {
          heading: plan.heading,
          rows: cells,
          // The day in the file's name is the funder's own, as the times inside it are.
          fileName: `saved-view-${todayIn(timeZone)}.csv`,
          requesterId: request.requested_by,
        });
        await db
          .updateTable('app.job_request')
          .set({ status: 'ready', output_file_id: fileId })
          .where('id', '=', job.jobRequestId)
          .execute();
        await job.audit({
          action: 'platform.document.generated',
          entityId: job.jobRequestId,
          changes: {
            'app.file.id': { after: fileId },
            'grants.saved_view.id': { after: view.id },
            'grants.application.id': { before: null, after: rows.length },
          },
        });
      },
      (error) => {
        job.recordsFailure?.('internal', error);
      },
    );
    if (!made) return fail('internal');
    return 'done';
  };
}

async function tenantOf(tx: Tx): Promise<string> {
  const { tenant } = await tx
    .selectNoFrom((eb) => eb.fn<string>('app.current_tenant_id', []).as('tenant'))
    .executeTakeFirstOrThrow();
  return tenant;
}
