// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migration 0173 copy lists and caps from the engage
// contracts. This reads each check back from the database and compares it
// with what it copies, so neither can change alone. packages/db has no
// dependency on a module, so the contracts are loaded by path at run time
// rather than imported.

import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface EngageContracts {
  readonly audienceKinds: readonly string[];
  readonly mailingStates: readonly string[];
  readonly deliveryStates: readonly string[];
  readonly MAX_BODY: number;
  readonly outcomeCodeSchema: { safeParse(value: unknown): { success: boolean } };
}

const CONTRACTS = new URL('../../../../modules/engage/src/contracts/index.ts', import.meta.url);
const PARTY = new URL('../../../../modules/party/src/contracts/index.ts', import.meta.url);

let engage: EngageContracts;
let purposeKey: { safeParse(value: unknown): { success: boolean } };
/** Each check in the schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  engage = (await import(CONTRACTS.href)) as EngageContracts;
  ({ consentPurposeSchema: purposeKey } = (await import(PARTY.href)) as {
    consentPurposeSchema: typeof purposeKey;
  });
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'engage'::regnamespace AND o.contype = 'c'`,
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

describe('the engage checks in migration 0173', () => {
  it('copy the audience kinds and the mailing and delivery states', () => {
    expect(literals('mailing_audience_kind_check')).toEqual(engage.audienceKinds);
    expect(literals('mailing_state_check')).toEqual(engage.mailingStates);
    expect(literals('delivery_state_check')).toEqual(engage.deliveryStates);
  });

  it('copy the caps on a name, a subject and a message', () => {
    expect(check('mailing_name_check')).toContain('<= 200)');
    expect(check('mailing_subject_check')).toContain('<= 200)');
    expect(check('mailing_body_check')).toContain(`<= ${String(engage.MAX_BODY)})`);
  });

  it("take every consent purpose key party takes as a mailing's purpose", () => {
    const pattern = /'(\^[^']+)'::text/.exec(check('mailing_purpose_check'))?.[1];
    expect(pattern).toBeDefined();
    for (const purpose of ['future_funding', 'ab', `a${'b'.repeat(39)}`, 'news_2']) {
      expect(purposeKey.safeParse(purpose).success, purpose).toBe(true);
      expect(purpose).toMatch(new RegExp(pattern ?? ''));
    }
  });

  it('take as an outcome code what the contract takes', () => {
    const pattern = /'(\^[^']+)'::text/.exec(check('delivery_code_check'))?.[1];
    const database = new RegExp(pattern ?? '$^');
    for (const code of ['no_consent', 'cancelled', 'recipient_refused', 'a', 'x'.repeat(40)]) {
      expect(database.test(code), code).toBe(true);
      expect(engage.outcomeCodeSchema.safeParse(code).success, code).toBe(true);
    }
    for (const code of ['', 'No consent', '1st', 'x'.repeat(41), 'a-b']) {
      expect(database.test(code), code).toBe(false);
      expect(engage.outcomeCodeSchema.safeParse(code).success, code).toBe(false);
    }
  });
});
