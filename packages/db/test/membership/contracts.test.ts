// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0460 to 0462 copy lists and caps from the
// membership contracts. This reads each check back from the database and
// compares it with what it copies, so neither can change alone. packages/db
// has no dependency on a module, so the contracts are loaded by path at run
// time rather than imported.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface MembershipContracts {
  readonly yearKinds: readonly string[];
  readonly gradeKinds: readonly string[];
  readonly directoryKinds: readonly string[];
  readonly listNames: readonly string[];
  readonly memberStatuses: readonly string[];
  readonly applicationKinds: readonly string[];
  readonly applicationStatuses: readonly string[];
  readonly sources: readonly string[];
  readonly chargeKinds: readonly string[];
  readonly chargeStatuses: readonly string[];
  readonly paymentKinds: readonly string[];
  readonly reviewStatuses: readonly string[];
  readonly APPLICATION_WORKFLOW: string;
  readonly APPLICATION_STEP: string;
  readonly MAX_MESSAGE: number;
  readonly MAX_NOTE: number;
  readonly MAX_WORDS: number;
}

const CONTRACTS = new URL('../../../../modules/membership/src/contracts/index.ts', import.meta.url);

let membership: MembershipContracts;
/** Each check in the membership schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  membership = (await import(CONTRACTS.href)) as MembershipContracts;
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'membership'::regnamespace AND o.contype = 'c'`,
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

describe('the membership checks in migrations 0460 to 0462', () => {
  it('copy every list the contracts name', () => {
    expect(literals('setting_year_kind_check')).toEqual(membership.yearKinds);
    expect(literals('setting_directory_check')).toEqual(membership.directoryKinds);
    expect(literals('grade_who_check')).toEqual(membership.gradeKinds);
    expect(literals('list_item_list_check')).toEqual(membership.listNames);
    expect(literals('member_status_check')).toEqual(membership.memberStatuses);
    expect(literals('application_kind_check')).toEqual(membership.applicationKinds);
    expect(literals('application_status_check')).toEqual(membership.applicationStatuses);
    expect(literals('application_source_check')).toEqual(membership.sources);
    expect(literals('charge_kind_check')).toEqual(membership.chargeKinds);
    expect(literals('charge_status_check')).toEqual(membership.chargeStatuses);
    expect(literals('payment_kind_check')).toEqual(membership.paymentKinds);
    expect(literals('booking_source_check')).toEqual(membership.sources);
    expect(literals('review_member_status_check')).toEqual(membership.reviewStatuses);
  });

  it('copy the caps on what people write', () => {
    expect(longest('application_message_check')).toBe(membership.MAX_MESSAGE);
    expect(longest('application_decision_words_check')).toBe(membership.MAX_WORDS);
    expect(longest('member_note_check')).toBe(membership.MAX_NOTE);
  });

  it('name the approval an application asks for', () => {
    expect(literals('application_approval_key')).toEqual([membership.APPLICATION_WORKFLOW]);
    expect(literals('application_approval_step')).toEqual([membership.APPLICATION_STEP]);
  });
});
