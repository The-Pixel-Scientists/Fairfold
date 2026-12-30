// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's types of fund. A tenant that has saved none has the
// four that ship. Every key once saved is kept, so a fund never loses its
// type: a type that is no longer wanted is archived.

import {
  fundsMessages,
  fundSettingsSchema,
  savedFundSettingsSchema,
  shippedFundSettings,
  type FundSettings,
  type FundSettingsInput,
  type FundType,
  type SavedFundSettings,
} from '../contracts/index.ts';
import {
  fieldProblem,
  fundsDb,
  iso,
  type Args,
  type FundsDependencies,
  type Tx,
} from './context.ts';

export async function readSettings(tx: Tx): Promise<FundSettings & { id: string | null }> {
  const row = await fundsDb(tx)
    .selectFrom('funds.settings')
    .select(['id', 'types', 'warn_days', 'income_fund_id'])
    .executeTakeFirst();
  if (row === undefined) return { id: null, ...shippedFundSettings };
  return {
    id: row.id,
    ...fundSettingsSchema.parse({
      types: row.types,
      warnDays: row.warn_days,
      incomeFundId: row.income_fund_id,
    }),
  };
}

/** The types alone, which is all the warehouse's reader needs and may read of the settings. */
export async function readTypes(tx: Tx): Promise<Pick<FundSettings, 'types'>> {
  const row = await fundsDb(tx).selectFrom('funds.settings').select('types').executeTakeFirst();
  return row === undefined
    ? shippedFundSettings
    : fundSettingsSchema.pick({ types: true }).parse(row);
}

async function readSaved(tx: Tx): Promise<SavedFundSettings> {
  const row = await fundsDb(tx)
    .selectFrom('funds.settings')
    .select('updated_at')
    .executeTakeFirst();
  const updatedAt = row === undefined ? null : iso(row.updated_at);
  return savedFundSettingsSchema.parse({ ...(await readSettings(tx)), updatedAt });
}

/** A fund's type by its key. A key with no type left reads as an unrestricted one named by its key. */
export function typeOf(settings: Pick<FundSettings, 'types'>, key: string): FundType {
  return (
    settings.types.find((type) => type.key === key) ?? {
      key,
      label: key,
      treatment: 'unrestricted',
      description: '',
      archived: true,
    }
  );
}

export function settingsHandlers(deps: FundsDependencies) {
  const field = fieldProblem(deps);

  async function getFundSettings({ tx }: Args<unknown>): Promise<SavedFundSettings> {
    return readSaved(tx);
  }

  async function setFundSettings({
    tx,
    context,
    input,
  }: Args<{ body: FundSettingsInput }>): Promise<SavedFundSettings> {
    const { types, warnDays, incomeFundId } = input.body;
    const db = fundsDb(tx);
    const before = await readSettings(tx);
    const keys = new Set(types.map((type) => type.key));
    if (before.types.some((type) => !keys.has(type.key))) {
      throw field('types', fundsMessages.typeKept);
    }
    if (incomeFundId !== null && incomeFundId !== before.incomeFundId) {
      const fund = await db
        .selectFrom('funds.fund')
        .select((eb) => [
          'closed_at',
          'gifts_to_capital',
          eb.fn<number>('cardinality', ['gifts_to_capital_changed_on']).as('changes'),
        ])
        .where('id', '=', incomeFundId)
        .executeTakeFirst();
      if (fund === undefined || fund.closed_at !== null) {
        throw field('incomeFundId', fundsMessages.incomeFund);
      }
      // It would take every gift with no fund, from whatever day, so no day's may go to its capital.
      if (fund.gifts_to_capital || fund.changes > 0) {
        throw field('incomeFundId', fundsMessages.incomeFundCapital);
      }
    }
    const values = {
      types: JSON.stringify(types),
      warn_days: warnDays,
      income_fund_id: incomeFundId,
      updated_by: context.membership.id,
    };
    const { id } = await db
      .insertInto('funds.settings')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'funds.settings.changed',
      entityId: id,
      changes: {
        'funds.settings.types': {},
        'funds.settings.warn_days': {},
        ...(incomeFundId === before.incomeFundId
          ? {}
          : {
              'funds.settings.income_fund_id': { before: before.incomeFundId, after: incomeFundId },
            }),
      },
    });
    return readSaved(tx);
  }

  return { getFundSettings, setFundSettings };
}
