// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0490 and 0491 copy lists and caps from the
// volunteers contracts. This reads each check back from the database and
// compares it with what it copies, so neither can change alone. packages/db
// has no dependency on a module, so the contracts are loaded by path at run
// time rather than imported.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface VolunteersContracts {
  readonly stageKinds: readonly string[];
  readonly stageGates: readonly string[];
  readonly requirementKinds: readonly string[];
  readonly listNames: readonly string[];
  readonly roleStatuses: readonly string[];
  readonly evidenceStatuses: readonly string[];
  readonly shiftStatuses: readonly string[];
  readonly bookingStatuses: readonly string[];
  readonly hoursStatuses: readonly string[];
  readonly claimStatuses: readonly string[];
  readonly EXPENSE_WORKFLOW: string;
  readonly EXPENSE_STEP: string;
}

const CONTRACTS = new URL('../../../../modules/volunteers/src/contracts/index.ts', import.meta.url);

let volunteers: VolunteersContracts;
/** Each check in the volunteers schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  volunteers = (await import(CONTRACTS.href)) as VolunteersContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'volunteers'::regnamespace AND o.contype = 'c'`,
    );
    return new Map(rows.map((row) => [row.name, row.definition]));
  });
}, 60_000);

/** The text literals in a check, in order. */
function literals(name: string): string[] {
  const definition = checks.get(name);
  if (definition === undefined) throw new Error(`There is no check named ${name}.`);
  return [...definition.matchAll(/'((?:[^']|'')*)'::text/g)].map((match) => match[1] ?? '');
}

describe('the volunteers checks in migrations 0490 and 0491', () => {
  it('copy every list the contracts name', () => {
    expect(literals('stage_kind_check')).toEqual(volunteers.stageKinds);
    expect(literals('stage_gate_check')).toEqual(volunteers.stageGates);
    expect(literals('requirement_kind_check')).toEqual(volunteers.requirementKinds);
    expect(literals('list_item_list_check')).toEqual(volunteers.listNames);
    expect(literals('role_status_check')).toEqual(volunteers.roleStatuses);
    expect(literals('evidence_status_check')).toEqual(volunteers.evidenceStatuses);
    expect(literals('shift_status_check')).toEqual(volunteers.shiftStatuses);
    expect(literals('booking_status_check')).toEqual(volunteers.bookingStatuses);
    expect(literals('hours_status_check')).toEqual(volunteers.hoursStatuses);
    expect(literals('expense_claim_status_check')).toEqual(volunteers.claimStatuses);
  });

  it('name the approval a claim asks for', () => {
    expect(literals('expense_claim_approval_key')).toEqual([volunteers.EXPENSE_WORKFLOW]);
    expect(literals('expense_claim_approval_step')).toEqual([volunteers.EXPENSE_STEP]);
  });
});
