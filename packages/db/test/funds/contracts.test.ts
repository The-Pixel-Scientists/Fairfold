// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0409 and 0500 copy lists and caps from the funds
// contracts. This reads each check back from the database and compares it
// with what it copies, so neither can change alone. packages/db has no
// dependency on a module, so the contracts are loaded by path at run time
// rather than imported.

import { MAX_MONEY_MINOR } from '@pixel-scientists/domain/platform';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface FundsContracts {
  readonly fundUses: readonly string[];
  readonly moveStatuses: readonly string[];
  readonly MOVE_WORKFLOW: string;
  readonly MOVE_STEP: string;
}

const CONTRACTS = new URL('../../../../modules/funds/src/contracts/index.ts', import.meta.url);

let funds: FundsContracts;
/** Each check in the funds schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  funds = (await import(CONTRACTS.href)) as FundsContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'funds'::regnamespace AND o.contype = 'c'`,
    );
    return new Map(rows.map((row) => [row.name, row.definition]));
  });
}, 60_000);

function check(name: string): string {
  const definition = checks.get(name);
  if (definition === undefined) throw new Error(`There is no check named ${name}.`);
  return definition;
}

/** The text literals in a check, in order. */
const literals = (name: string) =>
  [...check(name).matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');

describe('the funds checks in migration 0409', () => {
  it('copy what a fund may pay for, the states of a move and its workflow', () => {
    expect(literals('fund_uses')).toEqual(funds.fundUses);
    expect(literals('budget_move_status')).toEqual(funds.moveStatuses);
    expect(literals('budget_move_approval_key')).toEqual([funds.MOVE_WORKFLOW]);
    expect(literals('budget_move_approval_step')).toEqual([funds.MOVE_STEP]);
  });

  it('cap every amount as every other amount is', () => {
    for (const name of [
      'budget_amount',
      'allocation_amount',
      'budget_move_amount',
      'accounts_figure_amount',
      'accounts_figure_promised',
    ]) {
      expect(check(name)).toContain(`<= '${String(MAX_MONEY_MINOR)}'::bigint`);
    }
  });
});
