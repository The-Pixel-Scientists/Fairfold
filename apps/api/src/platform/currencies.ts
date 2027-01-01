// SPDX-License-Identifier: AGPL-3.0-or-later
//
// A funder's currencies and exchange rates (#144, migration 0291). The
// policy has already checked the route's permission. The base currency is
// fixed once a payment has been asked for, as each payment's base amount is
// in it; a currency stays one the funder awards in while a round that is
// not closed uses it. Rates are only ever added: the newest rate on or
// before a day is the one in use that day.

import type { DB as AppDB } from '@pixel-scientists/db/generated/app';
import type { DB as FinanceDB } from '@pixel-scientists/db/generated/finance';
import type { DB as GrantsDB } from '@pixel-scientists/db/generated/grants';
import {
  currencyMessages,
  getCurrencySettings,
  isCurrency,
  listExchangeRates,
  MAX_LISTED_RATES,
  recordExchangeRate,
  updateCurrencySettings,
  type CurrencySettings,
  type ExchangeRate,
} from '@pixel-scientists/domain/platform';
import { peopleByUserIds } from '@pixel-scientists/party/server';

import type { TenantTransaction } from '../database.ts';
import { ApiError } from '../problems.ts';
import { route, type Handler, type Route } from '../routes/register.ts';
import { tenantChange } from '../routes/stale.ts';

type Tables = Pick<AppDB, 'app.tenant' | 'app.exchange_rate' | 'app.membership'> &
  Pick<FinanceDB, 'finance.payment_request'> &
  Pick<GrantsDB, 'grants.round' | 'grants.programme'>;

const db = (tx: TenantTransaction) => tx.$extendTables<Tables>();

const refuse = (status: 400 | 409, detail: string, field?: string) =>
  new ApiError(
    status,
    detail,
    field === undefined ? undefined : { errors: [{ field, message: detail }] },
  );

/** A rate as numeric gives it back, without the zeros its scale pads it with: 1.17250000 is 1.1725. */
export const plainRate = (stored: string): string =>
  stored.includes('.') ? stored.replace(/0+$/, '').replace(/\.$/, '') : stored;

const day = (value: Date | string): string =>
  typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);

async function readSettings(tx: TenantTransaction, tenant: string, lock = false) {
  const query = db(tx)
    .selectFrom('app.tenant')
    .select(['base_currency', 'award_currencies', 'updated_at'])
    .where('id', '=', tenant);
  return (lock ? query.forUpdate() : query).executeTakeFirstOrThrow();
}

/** Whether any payment has been asked for, whose base amount is in the base currency. */
async function baseFixed(tx: TenantTransaction): Promise<boolean> {
  const found = await db(tx).selectFrom('finance.payment_request').select('id').limit(1).execute();
  return found.length > 0;
}

async function settingsOf(tx: TenantTransaction, tenant: string): Promise<CurrencySettings> {
  const row = await readSettings(tx, tenant);
  return {
    base: row.base_currency,
    awardCurrencies: row.award_currencies,
    baseFixed: await baseFixed(tx),
    updatedAt: row.updated_at.toISOString(),
  };
}

export const getCurrencySettingsHandler: Handler<typeof getCurrencySettings> = ({ tx, context }) =>
  settingsOf(tx, context.session.tenant);

export const updateCurrencySettingsHandler: Handler<typeof updateCurrencySettings> = async ({
  tx,
  context,
  input,
}) => {
  const tenant = context.session.tenant;
  const { base, awardCurrencies } = input.body;
  const before = await readSettings(tx, tenant, true);
  if (before.base_currency !== base && (await baseFixed(tx))) {
    throw refuse(409, currencyMessages.baseFixed, 'body.base');
  }
  const dropped = before.award_currencies.filter(
    (code) => !(awardCurrencies as readonly string[]).includes(code),
  );
  if (dropped.length > 0) {
    const used = await db(tx)
      .selectFrom('grants.round as r')
      .innerJoin('grants.programme as p', 'p.id', 'r.programme_id')
      .select('r.currency')
      .where('r.currency', 'in', dropped)
      .where('p.status', 'in', ['draft', 'open'])
      .limit(1)
      .executeTakeFirst();
    if (used !== undefined) {
      throw refuse(409, currencyMessages.inUse(used.currency), 'body.awardCurrencies');
    }
  }
  const same =
    before.base_currency === base &&
    before.award_currencies.length === awardCurrencies.length &&
    before.award_currencies.every((code, index) => code === awardCurrencies[index]);
  if (!same) {
    await db(tx)
      .updateTable('app.tenant')
      .set({ base_currency: base, award_currencies: awardCurrencies })
      .where('id', '=', tenant)
      .execute();
    await context.audit.record({
      action: 'platform.currencies.updated',
      entityId: tenant,
      changes: {
        ...(before.base_currency === base
          ? {}
          : { 'app.tenant.base_currency': { before: before.base_currency, after: base } }),
        'app.tenant.award_currencies': {
          before: before.award_currencies.join(','),
          after: awardCurrencies.join(','),
        },
      },
    });
  }
  return settingsOf(tx, tenant);
};

const rateColumns = [
  'id',
  'currency',
  'base_currency',
  'rate',
  'effective_on',
  'created_at',
  'created_by',
] as const;

interface RateRow {
  id: string;
  currency: string;
  base_currency: string;
  rate: string;
  effective_on: Date | string;
  created_at: Date | string;
  created_by: string;
}

/** Each membership's name, or "A former member" where the account has no person record. */
async function recorders(
  tx: TenantTransaction,
  membershipIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  const ids = [...new Set(membershipIds)];
  if (ids.length === 0) return new Map();
  const members = await db(tx)
    .selectFrom('app.membership')
    .select(['id', 'user_id'])
    .where('id', 'in', ids)
    .execute();
  const people = await peopleByUserIds(
    tx,
    members.map(({ user_id }) => user_id),
  );
  return new Map(
    members.map(({ id, user_id }) => {
      const person = people.get(user_id);
      const name = [person?.givenName, person?.familyName].filter(Boolean).join(' ');
      return [id, name === '' ? 'A team member' : name];
    }),
  );
}

const toRate = (row: RateRow, names: ReadonlyMap<string, string>): ExchangeRate => ({
  id: row.id,
  currency: row.currency,
  base: row.base_currency,
  rate: plainRate(row.rate),
  effectiveOn: day(row.effective_on),
  recordedAt: new Date(row.created_at).toISOString(),
  recordedBy: names.get(row.created_by) ?? 'A team member',
});

export const listExchangeRatesHandler: Handler<typeof listExchangeRates> = async ({
  tx,
  context,
}) => {
  const settings = await readSettings(tx, context.session.tenant);
  const base = settings.base_currency;
  const history = (await db(tx)
    .selectFrom('app.exchange_rate')
    .select(rateColumns)
    .where('base_currency', '=', base)
    .orderBy('effective_on', 'desc')
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .limit(MAX_LISTED_RATES)
    .execute()) as RateRow[];
  const current = (await db(tx)
    .selectFrom('app.exchange_rate')
    .distinctOn('currency')
    .select(rateColumns)
    .where('base_currency', '=', base)
    // Today in UTC, as the date a rate takes effect is written.
    .where('effective_on', '<=', (eb) =>
      eb.cast<Date>(eb.val(new Date().toISOString().slice(0, 10)), 'date'),
    )
    .orderBy('currency')
    .orderBy('effective_on', 'desc')
    .orderBy('created_at', 'desc')
    .execute()) as RateRow[];
  const names = await recorders(
    tx,
    [...history, ...current].map(({ created_by }) => created_by),
  );
  const today = new Map(current.map((row) => [row.currency, toRate(row, names)]));
  return {
    base,
    current: settings.award_currencies
      .filter((code) => code !== base)
      .map((currency) => ({ currency, rate: today.get(currency) ?? null })),
    history: history.map((row) => toRate(row, names)),
  };
};

async function readRate(tx: TenantTransaction, id: string): Promise<ExchangeRate> {
  const row = (await db(tx)
    .selectFrom('app.exchange_rate')
    .select(rateColumns)
    .where('id', '=', id)
    .executeTakeFirst()) as RateRow | undefined;
  if (row === undefined) throw new ApiError(404, undefined, { reason: 'not_found' });
  return toRate(row, await recorders(tx, [row.created_by]));
}

export const recordExchangeRateHandler: Handler<typeof recordExchangeRate> = async ({
  tx,
  context,
  input,
}) => {
  const { currency, rate, effectiveOn } = input.body;
  const settings = await readSettings(tx, context.session.tenant);
  if (currency === settings.base_currency) {
    throw refuse(400, currencyMessages.isBase, 'body.currency');
  }
  if (!settings.award_currencies.includes(currency) || !isCurrency(currency)) {
    throw refuse(400, currencyMessages.notAwarded, 'body.currency');
  }
  const { id } = await db(tx)
    .insertInto('app.exchange_rate')
    .values((eb) => ({
      tenant_id: eb.fn<string>('app.current_tenant_id', []),
      currency,
      base_currency: settings.base_currency,
      rate,
      effective_on: effectiveOn,
      created_by: context.membership.id,
    }))
    .returning('id')
    .executeTakeFirstOrThrow();
  await context.audit.record({
    action: 'platform.exchange_rate.recorded',
    entityId: id,
    changes: {
      'app.exchange_rate.currency': { after: currency },
      'app.exchange_rate.base_currency': { after: settings.base_currency },
      'app.exchange_rate.rate': { after: rate },
      'app.exchange_rate.effective_on': { after: effectiveOn },
    },
  });
  return readRate(tx, id);
};

export const currencyRoutes: readonly Route[] = [
  route(getCurrencySettings, getCurrencySettingsHandler),
  route(updateCurrencySettings, updateCurrencySettingsHandler, tenantChange),
  route(listExchangeRates, listExchangeRatesHandler),
  route(recordExchangeRate, recordExchangeRateHandler, {
    // A repeated record answers the rate it made.
    replay: async ({ tx, id }) => {
      if (id === null) throw new ApiError(404, undefined, { reason: 'not_found' });
      return readRate(tx, id);
    },
  }),
];
