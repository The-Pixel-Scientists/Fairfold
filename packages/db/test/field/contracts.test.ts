// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migration 0521 copy lists and caps from the Field App's
// contracts. This reads each back from the database and compares it with
// what it copies, so neither can change alone. packages/db has no dependency
// on a module, so the contracts are loaded by path at run time.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface FieldContracts {
  readonly submissionStatuses: readonly string[];
  readonly MAX_FIELDS: number;
  readonly defaultPhoneRules: Readonly<Record<string, number | boolean>>;
}

const CONTRACTS = new URL('../../../../modules/field/src/contracts/index.ts', import.meta.url);

let field: FieldContracts;
let checks: Map<string, string>;
let defaults: Map<string, string>;

beforeAll(async () => {
  field = (await import(CONTRACTS.href)) as FieldContracts;
  await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'field'::regnamespace AND o.contype = 'c'`,
    );
    checks = new Map(rows.map((row) => [row.name, row.definition]));
    const { rows: columns } = await client.query<{ name: string; value: string }>(
      `SELECT a.attname AS name, pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS value
         FROM pg_catalog.pg_attrdef d
         JOIN pg_catalog.pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
        WHERE d.adrelid = 'field.setting'::regclass`,
    );
    defaults = new Map(columns.map((row) => [row.name, row.value]));
  });
}, 60_000);

describe('the field checks in migration 0521', () => {
  it('copy the states of a send and the most answers one holds', () => {
    const status = checks.get('submission_status_check') ?? '';
    expect([...status.matchAll(/'([a-z]+)'::text/g)].map((match) => match[1])).toEqual(
      field.submissionStatuses,
    );
    expect(checks.get('submission_changed_check')).toBe(
      `CHECK ((cardinality(changed) <= ${String(field.MAX_FIELDS)}))`,
    );
  });

  it('start from the rules a phone keeps until an organisation sets its own', () => {
    const { holdDays, lockMinutes, passcodeTries, photos } = field.defaultPhoneRules;
    expect(defaults.get('hold_days')).toBe(String(holdDays));
    expect(defaults.get('lock_minutes')).toBe(String(lockMinutes));
    expect(defaults.get('passcode_tries')).toBe(String(passcodeTries));
    expect(defaults.get('photos')).toBe(String(photos));
  });
});
