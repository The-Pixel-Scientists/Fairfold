// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The Field App's lists that copy another file's: every audit action has a
// subject rule, and subject access reads every classified column. The
// classification map is the db package's, which a module's own code may not
// import.

import { describe, expect, it } from 'vitest';

import { classification, subjectPaths } from '../../../../packages/db/classification.ts';
import { fieldAuditActions } from '../contracts/index.ts';
import * as server from './index.ts';
import { lastMonths } from './overview.ts';
import { subjectTables } from './subject-data.ts';

it('has a subject rule for each action, and a reason for each with none', () => {
  expect(Object.keys(server.fieldSubjectRules).sort()).toEqual([...fieldAuditActions].sort());
  for (const [action, rule] of Object.entries(server.fieldSubjectRules)) {
    expect('none' in rule, action).toBe(!/^field\.(?:packet|submission)\./.test(action));
  }
});

describe('subject access', () => {
  it('reads every table that names a party, with every column at its class', () => {
    const named = Object.entries(subjectPaths).filter(
      ([table, path]) => table.startsWith('field.') && path.kind === 'party',
    );
    expect(Object.keys(subjectTables).sort()).toEqual(named.map(([table]) => table).sort());
    for (const [table, columns] of Object.entries(subjectTables)) {
      expect(subjectPaths[table]).toEqual({ kind: 'party', column: 'subject_party_id' });
      expect(Object.fromEntries(columns), table).toEqual(
        Object.fromEntries(
          Object.entries(classification[table] ?? {}).map(([name, entry]) => [
            name,
            entry.sensitivity,
          ]),
        ),
      );
    }
  });
});

it('counts 12 months back in the tenant’s own time', () => {
  // Half past eleven on 31 December in London is already January in Auckland.
  const now = new Date('2026-12-31T23:30:00Z');
  expect(lastMonths('Europe/London', now).at(-1)).toBe('2026-12');
  expect(lastMonths('Pacific/Auckland', now)).toEqual([
    ...Array.from({ length: 11 }, (_, index) => `2026-${String(index + 2).padStart(2, '0')}`),
    '2027-01',
  ]);
});
