// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stored changes as the log's response schema takes them. Two kinds of
// writer keep something the schema refuses, and one such event answered 500
// for the whole page it was on:
// - a theme's changed tokens are a map from token path to value. Here the map
//   is a list of `path: value` lines, so the values the writer kept are shown
//   and nothing the writer withheld is added;
// - the database's own functions (an erasure, a retention run, a restore)
//   keep a reason or a count under a plain name. Here each has a field id,
//   and a count of a table's rows is under its id column, as in
//   `platform.erasure.completed`.
// Anything else the schema would refuse is left out, so one event can never
// close the log.

import type { AuditChanges } from '@pixel-scientists/db';
import {
  changedFieldSchema,
  fieldChangeSchema,
  type AuditEvent,
} from '@pixel-scientists/domain/platform/audit-log';

const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const tokenText = (token: unknown): string =>
  typeof token === 'string' || typeof token === 'number' ? String(token) : 'not set';

const asLines = (value: unknown): unknown =>
  isMap(value)
    ? Object.entries(value).map(([path, token]) => `${path}: ${tokenText(token)}`)
    : value;

/** What the database's functions call it, and the column it is. */
const PLAIN_NAMES: Readonly<Record<string, string>> = {
  reason: 'app.job_request.reason',
  policy: 'app.retention_policy.policy',
  count: 'app.audit_event.id',
  kind: 'app.erasure_ledger.kind',
  subjectPartyId: 'app.erasure_ledger.subject_party_id',
  subjectKeyId: 'app.erasure_ledger.subject_key_id',
  auditEventId: 'app.erasure_ledger.audit_event_id',
};

/** The changes with a field id for each, whoever wrote them. */
function byField(changes: Readonly<Record<string, unknown>>): (readonly [string, unknown])[] {
  const { counts, target, deleted, anonymised, ...rest } = changes;
  return [
    ...Object.entries(rest).map(([name, value]) => {
      const field = PLAIN_NAMES[name];
      return field === undefined ? ([name, value] as const) : ([field, { after: value }] as const);
    }),
    ...(isMap(counts) ? Object.entries(counts) : []).map(
      ([table, count]) => [`${table}.id`, { after: count }] as const,
    ),
    ...(typeof target === 'string'
      ? [[`${target}.id`, { after: deleted ?? anonymised }] as const]
      : []),
  ];
}

export function readableChanges(changes: AuditChanges): AuditEvent['changes'] {
  return Object.fromEntries(
    byField(changes).flatMap(([field, change]) => {
      if (!changedFieldSchema.safeParse(field).success) return [];
      const { before, after } = isMap(change) ? change : {};
      const kept = fieldChangeSchema.safeParse({
        ...(before === undefined ? {} : { before: asLines(before) }),
        ...(after === undefined ? {} : { after: asLines(after) }),
      });
      return [[field, kept.success ? kept.data : {}]];
    }),
  );
}
