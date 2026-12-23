// SPDX-License-Identifier: AGPL-3.0-or-later
//
// The organisation's kinds of money owed, the wording of its reminders and
// how often it chases. A tenant that has saved none has what ships. Every
// kind once saved is kept, so money owed never loses its kind: one that is
// no longer wanted is archived.

import {
  financeMessages,
  owedSettingsSchema,
  shippedOwedSettings,
  type OwedSettings,
  type OwedSettingsInput,
} from '../contracts/index.ts';
import {
  fieldProblem,
  financeDb,
  type Args,
  type FinanceDependencies,
  type Tx,
} from './context.ts';

export async function readOwedSettings(tx: Tx): Promise<OwedSettings> {
  const row = await financeDb(tx)
    .selectFrom('finance.owed_settings')
    .select(['kinds', 'templates', 'chase_days'])
    .executeTakeFirst();
  return row === undefined
    ? shippedOwedSettings
    : owedSettingsSchema.parse({
        kinds: row.kinds,
        templates: row.templates,
        chaseDays: row.chase_days,
      });
}

/** A kind's name by its key. A key with no kind left reads as the key. */
export const kindOf = (settings: OwedSettings, key: string) => ({
  key,
  label: settings.kinds.find((kind) => kind.key === key)?.label ?? key,
});

export function owedSettingsHandlers(deps: FinanceDependencies) {
  const field = fieldProblem(deps);

  const getOwedSettings = ({ tx }: Args<unknown>): Promise<OwedSettings> => readOwedSettings(tx);

  async function setOwedSettings({
    tx,
    context,
    input,
  }: Args<{ body: OwedSettingsInput }>): Promise<OwedSettings> {
    const { kinds, templates, chaseDays } = input.body;
    const before = await readOwedSettings(tx);
    const keys = new Set(kinds.map((kind) => kind.key));
    if (before.kinds.some((kind) => !keys.has(kind.key))) {
      throw field('kinds', financeMessages.owedKindKept);
    }
    const values = {
      kinds: JSON.stringify(kinds),
      templates: JSON.stringify(templates),
      chase_days: chaseDays,
      updated_by: context.membership.id,
    };
    const { id } = await financeDb(tx)
      .insertInto('finance.owed_settings')
      .values((eb) => ({ tenant_id: eb.fn<string>('app.current_tenant_id', []), ...values }))
      .onConflict((conflict) => conflict.column('tenant_id').doUpdateSet(values))
      .returning('id')
      .executeTakeFirstOrThrow();
    await context.audit.record({
      action: 'finance.owed_settings.changed',
      entityId: id,
      changes: {
        'finance.owed_settings.kinds': {},
        'finance.owed_settings.templates': {},
        'finance.owed_settings.chase_days': { before: before.chaseDays, after: chaseDays },
      },
    });
    return { kinds, templates, chaseDays };
  }

  return { getOwedSettings, setOwedSettings };
}
