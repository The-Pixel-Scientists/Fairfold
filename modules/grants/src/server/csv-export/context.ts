// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What the CSV export handlers and job read from the platform (ADR 0016).
// The module never imports from the API: the API passes in the queue and
// the output writer. The acting member comes from the session alone, never
// from a request.

import type { Classification } from '@pixel-scientists/domain/forms';
import type { Permission } from '@pixel-scientists/domain/platform';

import type { GrantsDependencies } from '../programme/context.ts';
import type { Tx } from '../programme/tables.ts';
import type { ViewDependencies } from '../views/context.ts';

export interface CsvExportContext {
  readonly requestId: string;
  readonly membership: { readonly id: string; readonly permissions: ReadonlySet<Permission> };
}

/** What the request writes for the job to trust (ADR 0009). */
export interface CsvExportRequest {
  /** The saved view's id, and nothing else from the request. */
  readonly filters: { readonly viewId: string };
  readonly fieldIds: readonly string[];
  readonly answerClasses: Readonly<Record<string, Classification>>;
}

export interface CsvExportDependencies
  extends Pick<GrantsDependencies, 'notFound' | 'refuse'>, Pick<ViewDependencies, 'forbidden'> {
  /**
   * Writes the job request and its `grants.export.requested` event and
   * queues the job, in the request's transaction. Answers the request's id.
   */
  readonly queueCsvExport: (
    tx: Tx,
    by: { readonly membershipId: string; readonly requestId: string },
    request: CsvExportRequest,
  ) => Promise<string>;
}

/** What the job needs besides the transaction: the tenant's time zone and the output writer. */
export interface CsvExportJobDependencies extends Pick<GrantsDependencies, 'tenantTimeZone'> {
  /**
   * Writes the rows as a CSV file for the requester alone, each cell that
   * could start a formula escaped, and answers its id. Throws if the file
   * would be too large.
   */
  readonly store: (
    tx: Tx,
    output: {
      readonly heading: readonly string[];
      readonly rows: AsyncIterable<readonly string[]> | Iterable<readonly string[]>;
      readonly fileName: string;
      readonly requesterId: string;
    },
  ) => Promise<string>;
}
