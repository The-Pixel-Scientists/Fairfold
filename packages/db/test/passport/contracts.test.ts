// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0420 and 0421 copy lists and caps from the
// passport contracts. This reads each check back from the database and
// compares it with what it copies, so neither can change alone.
// packages/db has no dependency on a module, so the contracts are loaded by
// path at run time rather than imported.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface PassportContracts {
  readonly accountsChecks: readonly string[];
  readonly documentCodes: readonly string[];
  readonly profileSections: readonly string[];
  readonly requestStatuses: readonly string[];
  readonly shareStatuses: readonly string[];
}

const CONTRACTS = new URL('../../../../modules/passport/src/contracts/index.ts', import.meta.url);

let passport: PassportContracts;
let checks: Map<string, string>;

beforeAll(async () => {
  passport = (await import(CONTRACTS.href)) as PassportContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'passport'::regnamespace AND o.contype = 'c'`,
    );
    return new Map(rows.map((row) => [row.name, row.definition]));
  });
}, 60_000);

function check(name: string): string {
  const definition = checks.get(name);
  if (definition === undefined) throw new Error(`There is no check named ${name}.`);
  return definition;
}

const literals = (name: string) =>
  [...check(name).matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');

describe('the passport checks', () => {
  it('copy the sections of a profile wherever sections are kept', () => {
    for (const name of [
      'request_template_sections_known',
      'profile_request_sections_known',
      'received_profile_sections_known',
      'share_asked_sections_known',
      'share_sections_known',
    ]) {
      expect(literals(name), name).toEqual(passport.profileSections);
    }
  });

  it('copy how accounts were checked, and the statuses that are stored', () => {
    expect(literals('profile_year_accounts_checked_check')).toEqual(passport.accountsChecks);
    // Closed is worked out from the last day, and never stored.
    const stored = (statuses: readonly string[]) =>
      statuses.filter((status) => status !== 'closed');
    expect(literals('profile_request_status_check')).toEqual(stored(passport.requestStatuses));
    expect(literals('share_status_check')).toEqual(stored(passport.shareStatuses));
  });

  it('take every code a kind of document starts with', () => {
    const pattern = /'(\^[^']+)'::text/.exec(check('document_kind_code_check'))?.[1];
    for (const code of passport.documentCodes) expect(code).toMatch(new RegExp(pattern ?? '$^'));
  });
});
