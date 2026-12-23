// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0442 and 0443 copy lists and defaults from the
// finder contracts. This reads each back from the database and compares it
// with what it copies, so neither can change alone. packages/db has no
// dependency on a module, so the contracts are loaded by path at run time.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface FinderContracts {
  readonly signOffRules: readonly string[];
  readonly stageKinds: readonly string[];
  readonly choiceLists: readonly string[];
  readonly fitDecisions: readonly string[];
  readonly limitKinds: readonly string[];
  readonly payers: readonly string[];
}

const CONTRACTS = new URL('../../../../modules/finder/src/contracts/index.ts', import.meta.url);

let finder: FinderContracts;
let checks: Map<string, string>;

beforeAll(async () => {
  finder = (await import(CONTRACTS.href)) as FinderContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'finder'::regnamespace AND o.contype = 'c'`,
    );
    return new Map(rows.map((row) => [row.name, row.definition]));
  });
}, 60_000);

const literals = (name: string) =>
  [...(checks.get(name) ?? '').matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');

describe('the finder checks', () => {
  it('copy every list the contracts give', () => {
    expect(literals('setting_sign_off_check')).toEqual(finder.signOffRules);
    expect(literals('stage_kind_check')).toEqual(finder.stageKinds);
    expect(literals('bid_state_check')).toEqual(finder.stageKinds);
    expect(literals('choice_list_check')).toEqual(finder.choiceLists);
    expect(literals('fit_check_decision_check')).toEqual(finder.fitDecisions);
    expect(literals('bid_question_limit_kind_check')).toEqual(finder.limitKinds);
    expect(literals('budget_line_paid_by_check')).toEqual(finder.payers);
  });
});
