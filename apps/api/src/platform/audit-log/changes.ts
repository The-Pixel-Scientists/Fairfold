// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Stored changes as the log's response schema takes them. The writer keeps a
// theme's changed tokens as a map from token path to value, which the schema
// refuses: a page that held one answered 500. Here the map is a list of
// `path: value` lines, so the values the writer kept are shown and nothing
// the writer withheld is added.

import type { AuditChanges } from '@pixel-scientists/db';
import type { AuditEvent } from '@pixel-scientists/domain/platform/audit-log';

const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const tokenText = (token: unknown): string =>
  typeof token === 'string' || typeof token === 'number' ? String(token) : 'not set';

const asLines = (value: unknown): unknown =>
  isMap(value)
    ? Object.entries(value).map(([path, token]) => `${path}: ${tokenText(token)}`)
    : value;

export function readableChanges(changes: AuditChanges): AuditEvent['changes'] {
  return Object.fromEntries(
    Object.entries(changes).map(([field, { before, after }]) => [
      field,
      {
        ...(before === undefined ? {} : { before: asLines(before) }),
        ...(after === undefined ? {} : { after: asLines(after) }),
      },
    ]),
  ) as AuditEvent['changes'];
}
