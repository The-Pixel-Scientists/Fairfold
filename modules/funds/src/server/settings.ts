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

/** Also what the warehouse reads, which may not see when they were saved. */
export async function readSettings(tx: Tx): Promise<FundSettings & { id: string | null }> {
  const row = await fundsDb(tx)
    .selectFrom('funds.settings')
    .select(['id', 'types', 'warn_days'])
    .executeTakeFirst();
  if (row === undefined) return { id: null, ...shippedFundSettings };
  return {
    id: row.id,
    ...fundSettingsSchema.parse({ types: row.types, warnDays: row.warn_days }),
  };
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
export function typeOf(settings: FundSettings, key: string): FundType {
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
    const { types, warnDays } = input.body;
    const db = fundsDb(tx);
    const before = await readSettings(tx);
    const keys = new Set(types.map((type) => type.key));
    if (before.types.some((type) => !keys.has(type.key))) {
      throw field('types', fundsMessages.typeKept);
    }
    const values = {
      types: JSON.stringify(types),
      warn_days: warnDays,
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
      changes: { 'funds.settings.types': {}, 'funds.settings.warn_days': {} },
    });
    return readSaved(tx);
  }

  return { getFundSettings, setFundSettings };
}
