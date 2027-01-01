// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Refusing a save made from a copy that is out of date (ADR 0089). The
// request says when the copy it changed was last changed. If the record has
// changed since, the save is refused with words that say so, and nothing is
// written. A request that says nothing is not checked.

import type { IncomingHttpHeaders } from 'node:http';

import {
  currentTenant,
  lockLastChange,
  lockTenantChange,
  type CheckedTable,
} from '@pixel-scientists/db';
import {
  openedAtHeader,
  saveIdHeader,
  staleProblem,
  unansweredSavesHeader,
} from '@pixel-scientists/domain/api';

import type { TenantTransaction } from '../database.ts';
import { ApiError } from '../problems.ts';
import { keysUsedAt } from './idempotency.ts';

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

/** When something still as Fairfold ships it last changed, so that the first change to it is checked too. */
export const AS_SHIPPED = new Date(0);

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

/**
 * Holds a name in the tenant until the transaction ends, so that saves of
 * something with no row of its own to lock take turns. Answers the tenant.
 */
export async function takeTurns(tx: TenantTransaction, name: string) {
  const tenant = await currentTenant(tx);
  await tx
    .selectNoFrom((eb) =>
      eb
        .fn('pg_advisory_xact_lock', [
          eb.fn('hashtextextended', [
            eb.cast(eb.val(`${name}:${tenant}`), 'text'),
            eb.cast(eb.val(0), 'bigint'),
          ]),
        ])
        .as('locked'),
    )
    .execute();
  return tenant;
}

/** The copy a save was made from, as its headers give it. The route's schema has checked each. */
export interface OpenedCopy {
  /** When it was last changed. */
  readonly openedAt: string | undefined;
  /** This save's own id. */
  readonly saveId: string | undefined;
  /** The ids of the saves made from it before, that had no answer. */
  readonly unanswered: readonly string[];
}

export function openedCopy(headers: IncomingHttpHeaders): OpenedCopy {
  const read = (name: string) => {
    const value = headers[name.toLowerCase()];
    return typeof value === 'string' ? value : undefined;
  };
  return {
    openedAt: read(openedAtHeader),
    saveId: read(saveIdHeader),
    unanswered: read(unansweredSavesHeader)?.split(',') ?? [],
  };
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
  routeId: string,
  { openedAt: opened, unanswered }: OpenedCopy,
): Promise<void> {
  if (opened === undefined) return;
  const changed = await lastChange(tx, params as Readonly<Record<string, string>>, body, {
    ...by,
    query: (query ?? {}) as AskedBy['query'],
  });
  // A record that is not there is the handler's to answer.
  if (changed === null || changed.getTime() === Date.parse(opened)) return;
  // Nobody has changed it since this person's own save went in, though its answer was lost (#1225).
  // That save was made from this copy too, so it was refused if anybody had changed it before.
  if (unanswered.length > 0) {
    const at = await keysUsedAt(tx, { membershipId: by.membershipId, routeId, keys: unanswered });
    if (at.some((time) => time.getTime() === changed.getTime())) return;
  }
  throw new ApiError(staleProblem.status, staleProblem.detail, {
    reason: 'record_changed',
    kind: { type: staleProblem.type, title: staleProblem.title },
  });
}
