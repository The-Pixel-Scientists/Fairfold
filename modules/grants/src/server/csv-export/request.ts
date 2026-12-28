// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Asking for a saved view's CSV export, and reading how it went (ADR 0009,
// "Jobs that act for a user"; S12-49). The route has checked the session
// and `grants.applications.export`; this also needs the permission to read
// applications, and resolves the view as the requester may use it. The
// request holds the view's id alone: the columns, filters and sort are read
// from the saved view, and the field list is computed from the data. The
// request, its audit event and its job are written in the request's
// transaction. Only the member who asked reads the request.

import { formatNumber } from '@pixel-scientists/domain/platform';
import {
  csvExportRequestSchema,
  EXPORT_READ_PERMISSION,
  type CsvExportRequest as CsvExportRequestBody,
} from '../../contracts/index.ts';
import type { JobRequest } from '../../contracts/export/jobs.ts';
import type { Tx } from '../programme/tables.ts';
import { resolveViewForViewer, type ResolvedView } from '../views/resolve.ts';
import type { CsvExportContext, CsvExportDependencies } from './context.ts';
import { exportPlan, matchingRows, MAX_EXPORT_ROWS } from './rows.ts';
import { csvExportDb } from './tables.ts';

export const CSV_EXPORT_KIND = 'view_csv_export';

const UNUSABLE = 'This view can no longer be used. Ask the member who saved it to save it again.';
const TOO_MANY = `This view holds more than ${formatNumber(MAX_EXPORT_ROWS)} submissions. Narrow its filters and export it again.`;

interface Args<I> {
  readonly tx: Tx;
  readonly context: CsvExportContext;
  readonly input: I;
}

/** The view as staff with these permissions may use it, or the refusal to answer. */
export async function viewForExport(
  tx: Tx,
  permissions: CsvExportContext['membership']['permissions'],
  viewId: string,
): Promise<ResolvedView | 'not_found' | 'forbidden' | 'unusable'> {
  const view = await resolveViewForViewer(tx, { audience: 'staff', permissions }, viewId);
  if (view === undefined) return 'not_found';
  return 'code' in view ? view.code : view;
}

/** A job request of `kind` that this member made, as the status routes answer it. */
export async function readOwnJobRequest(
  tx: Tx,
  kind: string,
  id: string,
  membershipId: string,
): Promise<JobRequest | undefined> {
  const request = await csvExportDb(tx)
    .selectFrom('app.job_request')
    .select(['status', 'failure_code', 'output_file_id', 'requested_at', 'expires_at'])
    .where('id', '=', id)
    .where('kind', '=', kind)
    .where('requested_by', '=', membershipId)
    .executeTakeFirst();
  if (request === undefined) return undefined;
  const requestedAt = request.requested_at.toISOString();
  if (request.status === 'failed') {
    return { id, requestedAt, status: 'failed', failureCode: request.failure_code ?? 'internal' };
  }
  if (request.status === 'ready') {
    if (request.output_file_id === null || request.expires_at === null) return undefined;
    // Past its expiry a file is refused even before the expiry job removes it.
    if (request.expires_at.getTime() <= Date.now()) return { id, requestedAt, status: 'expired' };
    return {
      id,
      requestedAt,
      status: 'ready',
      fileId: request.output_file_id,
      expiresAt: request.expires_at.toISOString(),
    };
  }
  return { id, requestedAt, status: request.status };
}

export function csvExportHandlers(deps: CsvExportDependencies) {
  async function requestCsvExport({
    tx,
    context,
    input,
  }: Args<{ body: CsvExportRequestBody }>): Promise<{ requestId: string }> {
    const { permissions } = context.membership;
    if (!permissions.has(EXPORT_READ_PERMISSION)) throw deps.forbidden();
    const body = csvExportRequestSchema.safeParse(input.body);
    if (!body.success) throw deps.notFound();
    const view = await viewForExport(tx, permissions, body.data.viewId);
    if (view === 'not_found') throw deps.notFound();
    if (view === 'forbidden') throw deps.forbidden();
    if (view === 'unusable') throw deps.refuse(409, UNUSABLE);
    const rows = await matchingRows(tx, view.filter);
    if (rows === undefined) throw deps.refuse(409, TOO_MANY);

    const { fieldIds, answerClasses } = exportPlan(view, rows);
    const requestId = await deps.queueCsvExport(
      tx,
      { membershipId: context.membership.id, requestId: context.requestId },
      { filters: { viewId: view.id }, fieldIds, answerClasses },
    );
    return { requestId };
  }

  async function readCsvExport({
    tx,
    context,
    input,
  }: Args<{ params: { requestId: string } }>): Promise<JobRequest> {
    const request = await readOwnJobRequest(
      tx,
      CSV_EXPORT_KIND,
      input.params.requestId,
      context.membership.id,
    );
    if (request === undefined) throw deps.notFound();
    return request;
  }

  /**
   * A retry with the same idempotency key answers the request it made. The
   * first answer holds no `id`, so it is the member's latest CSV export
   * request for the same view.
   */
  async function replayCsvExport({
    tx,
    context,
    input,
  }: Args<{ body: CsvExportRequestBody }>): Promise<{ requestId: string }> {
    const made = await csvExportDb(tx)
      .selectFrom('app.job_request')
      .select(['id', 'filters'])
      .where('kind', '=', CSV_EXPORT_KIND)
      .where('requested_by', '=', context.membership.id)
      .orderBy('requested_at', 'desc')
      .execute();
    const same = made.find(
      ({ filters }) => (filters as { viewId?: unknown } | null)?.viewId === input.body.viewId,
    );
    if (same === undefined) throw deps.notFound();
    return { requestId: same.id };
  }

  return { requestCsvExport, readCsvExport, replayCsvExport };
}
