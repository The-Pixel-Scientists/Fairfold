// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Which tools a feed's run needs to read (#367, ADR 0085). Every change to a
// record writes an audit event whose code starts with the tool that made it,
// so the events since the last run say which tools' records may differ. A
// run reads those tools again and leaves the rest as they were kept. It
// reads every tool when an event may have changed any of them (two records
// merged, a person erased, a tool switched on or off, the tenant's calendar
// or its retention), when the model changed, and once a day regardless,
// which puts right anything an event did not say.
//
// An event is dated when its transaction started, so one that has just been
// kept can be dated a moment ago. A run reads up to SETTLE_MILLIS before now
// and leaves what is newer to the next run. A transaction longer than that
// waits for the tool's next change or the daily read.

import type { DB } from '@pixel-scientists/db/generated/app';
import type { ModuleId } from '@pixel-scientists/domain/platform';

import type { TenantTransaction } from '../../../database.ts';
import type { Contribution } from '../snapshot.ts';

/** How long an event is left before a run counts on having seen all like it. */
export const SETTLE_MILLIS = 2 * 60_000;

/** How long a run may go on the audit log before one reads every tool. */
export const FULL_READ_MILLIS = 24 * 60 * 60_000;

/** Events that may change any tool's rows, by code or by the code's start. */
const touchesEverything = [
  'platform.module.',
  'platform.tenant.',
  'platform.erasure.completed',
  'platform.retention.applied',
  'party.party.',
  'crm.merge.confirmed',
  'crm.merge.reversed',
] as const;

/** Events that only say somebody looked, by the last part of the code. */
const looked: ReadonlySet<string> = new Set([
  'viewed',
  'found',
  'listed',
  'previewed',
  'downloaded',
  'exported',
  'responses_exported',
]);

/** Tools that write another's records: CRM adds and changes people and organisations. */
const alsoWrites: Readonly<Partial<Record<ModuleId, readonly ModuleId[]>>> = { crm: ['party'] };

/** The tools whose rows hold figures from the funder's own warehouse (ADR 0130). */
const holdFigures: readonly ModuleId[] = ['party', 'grants'];

/** The tools whose rows events with these codes may have changed, or `every`. */
export function toolsTouched(
  actions: Iterable<string>,
  contributions: readonly Pick<Contribution, 'module' | 'alsoReads'>[],
): ReadonlySet<ModuleId> | 'every' {
  const wrote = new Set<string>();
  for (const action of actions) {
    if (touchesEverything.some((start) => action.startsWith(start))) return 'every';
    if (looked.has(action.slice(action.lastIndexOf('.') + 1))) continue;
    if (action.startsWith('platform.warehouse_source.')) {
      for (const holder of holdFigures) wrote.add(holder);
      continue;
    }
    const module = action.slice(0, action.indexOf('.'));
    wrote.add(module);
    for (const other of alsoWrites[module as ModuleId] ?? []) wrote.add(other);
  }
  return new Set(
    contributions
      .filter(
        ({ module, alsoReads }) =>
          wrote.has(module) || (alsoReads ?? []).some((other) => wrote.has(other)),
      )
      .map(({ module }) => module),
  );
}

/** The codes of the audit events after `after`, up to and at `through`. */
export async function actionsBetween(
  tx: TenantTransaction,
  after: Date,
  through: Date,
): Promise<string[]> {
  const rows = await tx
    .$extendTables<Pick<DB, 'app.audit_event'>>()
    .selectFrom('app.audit_event')
    .select('action')
    .distinct()
    .where('occurred_at', '>', after)
    .where('occurred_at', '<=', through)
    .execute();
  return rows.map(({ action }) => action);
}
