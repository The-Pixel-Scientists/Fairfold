// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Refusing a save made from a copy that is out of date (ADR 0089). The
// request says when the copy it changed was last changed. If the record has
// changed since, the save is refused with words that say so, and nothing is
// written. A request that says nothing is not checked.

import type { IncomingHttpHeaders } from 'node:http';

import { lockLastChange, lockTenantChange, type CheckedTable } from '@pixel-scientists/db';
import { openedAtHeader, staleProblem } from '@pixel-scientists/domain/api';

import type { TenantTransaction } from '../database.ts';
import { ApiError } from '../problems.ts';

/** Who is saving, and the rest of the address, for a record only those two name, such as their own plan for a year. */
export interface AskedBy {
  readonly session: { readonly userId: string; readonly email: () => Promise<string> };
  readonly membershipId: string;
  readonly query: Readonly<Record<string, unknown>>;
}

/**
 * When a route's record last changed, holding it still for the save, or null
 * where there is none. `body` and `by` are for a record the path does not name.
 */
export type LastChange = (
  tx: TenantTransaction,
  params: Readonly<Record<string, string>>,
  body: unknown,
  by: AskedBy,
) => Promise<Date | null>;

/** The record whose id is the path parameter: `changeOf('funds.fund', 'fundId')`. */
export const changeOf = (table: CheckedTable, param: string): { lastChange: LastChange } => ({
  lastChange: (tx, params) => {
    const id = params[param];
    if (id === undefined) throw new Error(`The route has no parameter ${param}.`);
    return lockLastChange(tx, table, id);
  },
});

/** What the organisation itself is set up with: its name, words, days off and the rest, all in one row. */
export const tenantChange: { lastChange: LastChange } = {
  lastChange: (tx) => lockTenantChange(tx),
};

/** The header, which the route's schema has checked is a date and time. */
export function openedAt(headers: IncomingHttpHeaders): string | undefined {
  const value = headers[openedAtHeader.toLowerCase()];
  return typeof value === 'string' ? value : undefined;
}

export async function refuseStale(
  tx: TenantTransaction,
  lastChange: LastChange,
  {
    params,
    query,
    body,
  }: { readonly params?: unknown; readonly query?: unknown; readonly body?: unknown },
  by: Omit<AskedBy, 'query'>,
  opened: string | undefined,
): Promise<void> {
  if (opened === undefined) return;
  const changed = await lastChange(tx, params as Readonly<Record<string, string>>, body, {
    ...by,
    query: (query ?? {}) as AskedBy['query'],
  });
  // A record that is not there is the handler's to answer.
  if (changed === null || changed.getTime() === Date.parse(opened)) return;
  throw new ApiError(staleProblem.status, staleProblem.detail, {
    reason: 'record_changed',
    kind: { type: staleProblem.type, title: staleProblem.title },
  });
}
