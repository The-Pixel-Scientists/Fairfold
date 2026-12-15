// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The currency an application's money is in (#144): its round's, fixed once
// applications start. Budgets, the award, instalments and spend all follow
// it, so reads take the currency from here and never assume pounds.

import type { DB } from '@pixel-scientists/db/generated/grants';
import { convert, currencyOf, type Currency, type Money } from '@pixel-scientists/domain/platform';

import type { Tx } from './programme/tables.ts';

const db = (tx: Tx) => tx.$extendTables<Pick<DB, 'grants.application' | 'grants.round'>>();

/** The currency of each application's round, by application id. */
export async function applicationCurrencies(
  tx: Tx,
  applicationIds: readonly string[],
): Promise<ReadonlyMap<string, Currency>> {
  if (applicationIds.length === 0) return new Map();
  const rows = await db(tx)
    .selectFrom('grants.application as a')
    .innerJoin('grants.round as r', 'r.id', 'a.round_id')
    .select(['a.id', 'r.currency'])
    .where('a.id', 'in', [...new Set(applicationIds)])
    .execute();
  return new Map(rows.map(({ id, currency }) => [id, currencyOf(currency)]));
}

/** The currency of the application's round; pounds for one that cannot be found. */
export async function applicationCurrency(tx: Tx, applicationId: string): Promise<Currency> {
  return (await applicationCurrencies(tx, [applicationId])).get(applicationId) ?? 'GBP';
}

/** The platform tables a rate is read from (migration 0291), as app_api may read them. */
type RateTables = {
  'app.tenant': { id: string; base_currency: string; award_currencies: string[] };
  'app.exchange_rate': {
    currency: string;
    base_currency: string;
    rate: string;
    effective_on: Date;
    created_at: Date;
  };
};

/**
 * Turns amounts into the funder's base currency by the rate in use today
 * (#144), for totals across grants in different currencies. An amount in a
 * currency with no rate recorded is left out of a total and named in
 * `missing`, so a screen can say the total is short rather than be wrong.
 */
export interface BaseConverter {
  readonly base: Currency;
  /** The amount in the base currency, or null where its currency has no rate. */
  toBase(money: Money): Money | null;
  /** Currencies met with no rate, in the order met. */
  readonly missing: readonly Currency[];
}

export async function baseConverter(tx: Tx): Promise<BaseConverter> {
  const rates = tx.$extendTables<RateTables>();
  const tenant = await rates
    .selectFrom('app.tenant')
    .select('base_currency')
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirst();
  const base = currencyOf(tenant?.base_currency ?? 'GBP');
  const rows = await rates
    .selectFrom('app.exchange_rate')
    .distinctOn('currency')
    .select(['currency', 'rate'])
    .where('base_currency', '=', base)
    // Today in UTC, as the date a rate takes effect is written.
    .where('effective_on', '<=', (eb) =>
      eb.cast<Date>(eb.val(new Date().toISOString().slice(0, 10)), 'date'),
    )
    .orderBy('currency')
    .orderBy('effective_on', 'desc')
    .orderBy('created_at', 'desc')
    .execute();
  const today = new Map(rows.map(({ currency, rate }) => [currency, rate]));
  const missing: Currency[] = [];
  return {
    base,
    missing,
    toBase(money) {
      if (money.currency === base) return money;
      const rate = today.get(money.currency);
      if (rate === undefined) {
        if (!missing.includes(money.currency)) missing.push(money.currency);
        return null;
      }
      return convert(money, rate, base);
    },
  };
}

/** The currencies the funder awards in (Settings, Currencies), base first. */
export async function awardCurrencies(tx: Tx): Promise<readonly string[]> {
  const tenant = await tx
    .$extendTables<RateTables>()
    .selectFrom('app.tenant')
    .select(['base_currency', 'award_currencies'])
    .where('id', '=', (eb) => eb.fn<string>('app.current_tenant_id', []))
    .executeTakeFirst();
  if (tenant === undefined) return ['GBP'];
  return [...new Set([tenant.base_currency, ...tenant.award_currencies])];
}
