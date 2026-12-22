// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migration 0463 copy lists and caps from the dca contracts.
// This reads each check back from the database and compares it with what it
// copies, so neither can change alone. packages/db has no dependency on a
// module, so the contracts are loaded by path at run time rather than
// imported.

import { MAX_MONEY_MINOR } from '@pixel-scientists/domain/platform';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface DcaContracts {
  readonly purchaseApprovalStatuses: readonly string[];
  readonly sharedBases: readonly string[];
  readonly PURCHASE_WORKFLOW: string;
  readonly PURCHASE_STEP: string;
  readonly KEY_PATTERN: RegExp;
  readonly REFERENCE_PATTERN: RegExp;
}

const CONTRACTS = new URL('../../../../modules/dca/src/contracts/', import.meta.url);

let dca: DcaContracts;
/** Each check in the dca schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  dca = {
    ...((await import(new URL('index.ts', CONTRACTS).href)) as DcaContracts),
    ...((await import(new URL('schemas.ts', CONTRACTS).href)) as DcaContracts),
  };
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'dca'::regnamespace AND o.contype = 'c'`,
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

describe('the dca checks in migration 0463', () => {
  it('copy the states of an approval, its workflow and the ways to share a cost', () => {
    expect(literals('purchase_approval_status')).toEqual(dca.purchaseApprovalStatuses);
    expect(literals('purchase_approval_key')).toEqual([dca.PURCHASE_WORKFLOW]);
    expect(literals('purchase_approval_step')).toEqual([dca.PURCHASE_STEP]);
    expect(literals('shared_cost_basis')).toEqual(dca.sharedBases);
  });

  it('take the keys and the references the contracts take', () => {
    for (const name of [
      'project_kind',
      'project_stage',
      'project_activity',
      'team_member_role',
      'partner_role',
      'budget_line_category',
      'cost_category',
      'purchase_category',
      'contract_category',
      'support_kind',
    ]) {
      expect(literals(name)).toEqual([dca.KEY_PATTERN.source]);
    }
    for (const name of [
      'project_reference',
      'cost_reference',
      'contract_reference',
      'contract_payment_reference',
    ]) {
      expect(literals(name).map((source) => new RegExp(source).source)).toEqual([
        dca.REFERENCE_PATTERN.source,
      ]);
    }
  });

  it('cap every amount as every other amount is', () => {
    for (const name of [
      'budget_line_amount',
      'cost_amount',
      'purchase_estimate',
      'quote_amount',
      'purchase_approval_amount',
      'contract_value',
      'contract_payment_amount',
      'shared_cost_amount',
    ]) {
      expect(check(name)).toContain(`<= '${String(MAX_MONEY_MINOR)}'::bigint`);
    }
  });
});
