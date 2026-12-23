// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0425 and 0426 copy lists and caps from the
// people contracts. This reads each check back from the database and
// compares it with what it copies, so neither can change alone. packages/db
// has no dependency on a module, so the contracts are loaded by path at run
// time rather than imported.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface PeopleContracts {
  readonly stageKinds: readonly string[];
  readonly listNames: readonly string[];
  readonly vacancyStatuses: readonly string[];
  readonly salaryPeriods: readonly string[];
  readonly steps: readonly string[];
  readonly offerStatuses: readonly string[];
  readonly VACANCY_WORKFLOW: string;
  readonly VACANCY_STEP: string;
  readonly MAX_MESSAGE: number;
  readonly MAX_NOTE: number;
  readonly MAX_TERMS: number;
  readonly MAX_DESCRIPTION: number;
  readonly MIN_SCORES: number;
  readonly MAX_SCORES: number;
}

const CONTRACTS = new URL('../../../../modules/people/src/contracts/index.ts', import.meta.url);

let people: PeopleContracts;
/** Each check in the people schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  people = (await import(CONTRACTS.href)) as PeopleContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'people'::regnamespace AND o.contype = 'c'`,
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

/** The most characters a column's length check allows. */
function longest(name: string): number {
  const cap = /<= (\d+)/.exec(checks.get(name) ?? '')?.[1];
  if (cap === undefined) throw new Error(`${name} caps no length.`);
  return Number(cap);
}

describe('the people checks in migrations 0425 and 0426', () => {
  it('copy every list the contracts name', () => {
    expect(literals('stage_kind_check')).toEqual(people.stageKinds);
    expect(literals('list_item_list_check')).toEqual(people.listNames);
    expect(literals('vacancy_status_check')).toEqual(people.vacancyStatuses);
    expect(literals('vacancy_salary_per_check')).toEqual(people.salaryPeriods);
    expect(literals('offer_salary_per_check')).toEqual(people.salaryPeriods);
    expect(literals('sheet_step_check')).toEqual(people.steps);
    expect(literals('offer_status_check')).toEqual(people.offerStatuses);
  });

  it('copy the caps on what people write, and on a scale of scores', () => {
    expect(longest('candidate_message_check')).toBe(people.MAX_MESSAGE);
    expect(longest('candidate_note_check')).toBe(people.MAX_NOTE);
    expect(longest('offer_terms_check')).toBe(people.MAX_TERMS);
    expect(longest('vacancy_description_check')).toBe(people.MAX_DESCRIPTION);
    for (const name of ['setting_score_words', 'vacancy_score_words']) {
      expect(checks.get(name)).toContain(`>= ${String(people.MIN_SCORES)}`);
      expect(checks.get(name)).toContain(`<= ${String(people.MAX_SCORES)}`);
    }
  });

  it('name the approval a vacancy asks for', () => {
    expect(literals('vacancy_approval_key')).toEqual([people.VACANCY_WORKFLOW]);
    expect(literals('vacancy_approval_step')).toEqual([people.VACANCY_STEP]);
  });
});
