// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The checks in migrations 0446 and 0505 copy lists and caps from the fundraising
// contracts. This reads each check back from the database and compares it
// with what it copies, so neither can change alone. packages/db has no
// dependency on a module, so the contracts are loaded by path at run time
// rather than imported.

import { MAX_MONEY_MINOR } from '@pixel-scientists/domain/platform';
import { beforeAll, describe, expect, it } from 'vitest';

import { withClient } from '../connect.ts';

interface FundraisingContracts {
  readonly promiseKinds: readonly string[];
  readonly frequencies: readonly string[];
  readonly legacyShares: readonly string[];
  readonly voidReasons: readonly string[];
  readonly giftAidBars: readonly string[];
  readonly declarationWays: readonly string[];
  readonly claimStatuses: readonly string[];
  readonly letterWays: readonly string[];
  readonly letterStatuses: readonly string[];
  readonly paymentServices: readonly string[];
  readonly paymentPlatforms: readonly string[];
  readonly filePlatforms: readonly string[];
  readonly paymentSourceStatuses: readonly string[];
  readonly paymentKinds: readonly string[];
  readonly paymentStatuses: readonly string[];
  readonly depositKinds: readonly string[];
  readonly KEY_PATTERN: RegExp;
  readonly REFERENCE_PATTERN: RegExp;
}

const CONTRACTS = new URL('../../../../modules/fundraising/src/contracts/', import.meta.url);

let fundraising: FundraisingContracts;
/** Each check in the fundraising schema, by name, as pg_get_constraintdef prints it. */
let checks: Map<string, string>;

beforeAll(async () => {
  fundraising = {
    ...((await import(new URL('index.ts', CONTRACTS).href)) as FundraisingContracts),
    ...((await import(new URL('schemas.ts', CONTRACTS).href)) as FundraisingContracts),
  };
  checks = await withClient('app_api', async (client) => {
    const { rows } = await client.query<{ name: string; definition: string }>(
      `SELECT o.conname AS name, pg_catalog.pg_get_constraintdef(o.oid) AS definition
         FROM pg_catalog.pg_constraint o
        WHERE o.connamespace = 'fundraising'::regnamespace AND o.contype = 'c'`,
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

describe('the fundraising checks', () => {
  it('copy the lists the contracts have', () => {
    expect(literals('promise_kind')).toEqual(fundraising.promiseKinds);
    expect(literals('promise_frequency')).toEqual(fundraising.frequencies);
    expect(literals('legacy_share')).toEqual(fundraising.legacyShares);
    expect(literals('gift_void_reason')).toEqual(fundraising.voidReasons);
    expect(literals('gift_gift_aid_bar')).toEqual(fundraising.giftAidBars);
    expect(literals('declaration_way')).toEqual(fundraising.declarationWays);
    expect(literals('claim_status')).toEqual(fundraising.claimStatuses);
    expect(literals('letter_way')).toEqual(fundraising.letterWays);
    expect(literals('letter_status')).toEqual(fundraising.letterStatuses);
    expect(literals('payment_source_kind')).toEqual(fundraising.paymentServices);
    expect(literals('payment_source_status')).toEqual(fundraising.paymentSourceStatuses);
    expect(literals('payment_platform')).toEqual(fundraising.paymentPlatforms);
    expect(literals('deposit_platform')).toEqual(fundraising.paymentPlatforms);
    expect(literals('gift_import_platform').toSorted()).toEqual(
      fundraising.filePlatforms.toSorted(),
    );
    expect(literals('payment_kind')).toEqual(fundraising.paymentKinds);
    expect(literals('payment_status')).toEqual(fundraising.paymentStatuses);
    expect(literals('deposit_kind')).toEqual(fundraising.depositKinds);
  });

  it('take the keys and the references the contracts take', () => {
    for (const name of [
      'campaign_kind_key',
      'ask_kind_key',
      'ask_stage_key',
      'promise_method_key',
      'legacy_stage_key',
      'gift_method_key',
      'letter_template_key',
      'payment_source_method_key',
      'gift_import_method_key',
    ]) {
      expect(literals(name), name).toEqual([fundraising.KEY_PATTERN.source]);
    }
    for (const name of ['gift_reference', 'claim_hmrc_reference']) {
      expect(literals(name), name).toEqual([fundraising.REFERENCE_PATTERN.source]);
    }
  });

  it('cap every amount as every other amount is', () => {
    for (const name of [
      'campaign_target_minor',
      'ask_amount_minor',
      'promise_amount_minor',
      'promise_waived_minor',
      'promise_date_amount_minor',
      'legacy_estimate_minor',
      'gift_amount_minor',
      'gift_benefit_minor',
      'claim_received_minor',
      'claim_line_donation_minor',
      'small_line_amount_minor',
      'deposit_amount_minor',
      'payment_amount_minor',
    ]) {
      expect(check(name), name).toContain(`<= '${String(MAX_MONEY_MINOR)}'::bigint`);
    }
  });
});
