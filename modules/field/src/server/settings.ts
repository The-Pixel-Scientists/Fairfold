// SPDX-License-Identifier: AGPL-3.0-or-later
//
// What an organisation lets its phones do (ADR 0080). One row per tenant,
// and the shipped rules until there is one. Each change is audited with the
// values that changed, which are configuration. A phone hears of a change
// the next time it checks in.

import {
  defaultPhoneRules,
  fieldRefusals,
  type FieldSettings,
  type FieldSettingsInput,
  type PhoneRules,
} from '../contracts/index.ts';
import {
  fieldDb,
  isoOrNull,
  type Args,
  type FieldContext,
  type FieldDependencies,
  type Tx,
} from './context.ts';

interface Stored {
  readonly id: string | null;
  readonly rules: PhoneRules;
  readonly kindsOff: readonly string[];
  readonly updatedAt: Date | null;
}

export async function readSettings(tx: Tx): Promise<Stored> {
  const row = await fieldDb(tx).selectFrom('field.setting').selectAll().executeTakeFirst();
  if (row === undefined) {
    return { id: null, rules: defaultPhoneRules, kindsOff: [], updatedAt: null };
  }
  return {
    id: row.id,
    rules: {
      holdDays: row.hold_days,
      lockMinutes: row.lock_minutes,
      passcodeTries: row.passcode_tries,
      photos: row.photos,
    },
    kindsOff: row.kinds_off,
    updatedAt: row.updated_at,
  };
}

export function settingsHandlers<Context extends FieldContext>(deps: FieldDependencies<Context>) {
  const answer = ({ rules, kindsOff, updatedAt }: Stored): FieldSettings => ({
    ...rules,
    kinds: deps.sources().map(({ kind, label, module }) => ({
      kind,
      label,
      tool: deps.toolName(module),
      on: !kindsOff.includes(kind),
    })),
    updatedAt: isoOrNull(updatedAt),
  });

  async function getFieldSettings({ tx }: Args<Context, unknown>) {
    return answer(await readSettings(tx));
  }

  async function setFieldSettings({
    tx,
    context,
    input,
  }: Args<Context, { body: FieldSettingsInput }>) {
    const { body } = input;
    const known = new Set(deps.sources().map(({ kind }) => kind));
    if (!body.kindsOff.every((kind) => known.has(kind))) {
      throw deps.refuse(400, fieldRefusals.cannotGo);
    }
    const before = await readSettings(tx);
    const values = {
      hold_days: body.holdDays,
      lock_minutes: body.lockMinutes,
      passcode_tries: body.passcodeTries,
      photos: body.photos,
      kinds_off: [...body.kindsOff].sort(),
      updated_by: context.membership.id,
    };
    const db = fieldDb(tx);
    const { id } =
      before.id === null
        ? await db
            .insertInto('field.setting')
            .values((eb) => ({
              tenant_id: eb.fn<string>('app.current_tenant_id', []),
              ...values,
            }))
            .returning('id')
            .executeTakeFirstOrThrow()
        : await db
            .updateTable('field.setting')
            .set(values)
            .where('id', '=', before.id)
            .returning('id')
            .executeTakeFirstOrThrow();
    const changes: Record<string, { before: unknown; after: unknown }> = {};
    for (const [column, was, now] of [
      ['hold_days', before.rules.holdDays, body.holdDays],
      ['lock_minutes', before.rules.lockMinutes, body.lockMinutes],
      ['passcode_tries', before.rules.passcodeTries, body.passcodeTries],
      ['photos', before.rules.photos, body.photos],
      ['kinds_off', [...before.kindsOff].sort().join(' '), values.kinds_off.join(' ')],
    ] as const) {
      if (was !== now) changes[`field.setting.${column}`] = { before: was, after: now };
    }
    await context.audit.record({ action: 'field.settings.changed', entityId: id, changes });
    return answer(await readSettings(tx));
  }

  return { getFieldSettings, setFieldSettings };
}
